package com.wanwei.student.schedule;

import android.Manifest;
import android.app.AlarmManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * 课前提醒的原生面。JS 侧是 `src/native/reminders.ts`，换算在 `src/utils/reminders.ts`。
 *
 * ## 为什么自己写一个，而不是用 `@capacitor/local-notifications`
 *
 * 理由只有一条，但很硬：**Android 重启会清空 AlarmManager 里所有闹钟**，而官方插件在
 * Android 上不做重启恢复（ionic-team/capacitor#2830，至今未修），它的 PendingIntent
 * 标识又是私有的 —— 外部 receiver 没法替它重排。而"重启后照常响"对课程提醒是刚需：
 * 学生晚上关机充电，第二天早上的课就没了。项目里已经有 `NativeUpdaterPlugin` 这个
 * 先例，照着写一个同构的比自己补官方插件的窟窿省事。
 *
 * ## 边界在哪
 *
 * 这个类**不认识课表**。JS 每次进 App 把"从现在起 14 天"的提醒算成一串绝对时刻
 * （`{at, title, body}`）丢进来，原生只负责：整段替换闹钟、把清单落盘、
 * 到点弹通知。开机后由 `ReminderBootReceiver` 照着清单重排。
 *
 * ## 权限
 *
 * 精确闹钟**不需要用户点任何东西**：声明 `USE_EXACT_ALARM`（targetSdk 33+ 安装即授予，
 * 本项目 targetSdk 36 正好覆盖 Android 13+）和 `SCHEDULE_EXACT_ALARM`（Android 12 默认
 * 授予）之后，`setExactAndAllowWhileIdle` 直接可用。代价是这个声明过不了 Google Play
 * 审核（只放给闹钟/日历类应用），但本项目是侧载，不受影响。
 *
 * 唯一要用户点头的是 `POST_NOTIFICATIONS` —— 那是 Android 13 才有的**运行时**权限。
 * 用户在"注册完账号"时会被自动问一次，之后到设置页打开提醒开关时再问一次
 * （见 `store/useReminderStore.ts`）；被拒过的就在设置页留一条"去开启"的引导。
 */
@CapacitorPlugin(
        name = "NativeReminders",
        // ⚠️ 别名 "notifications" 在 requestPermissionForAlias 里要用到，两边保持一致
        permissions = {
                @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
        })
public class NativeRemindersPlugin extends Plugin {

    private static final String TAG = "NativeReminders";

    private static final String NOTIFICATIONS = "notifications";

    /** 测试提醒往后排多少毫秒。给用户当场看到效果用，也是真机验证的第一件事 */
    private static final long TEST_DELAY_MS = 10_000L;

    /* ────────────────────────── 重排 / 清空 ────────────────────────── */

    /**
     * 用这一批**整体替换**已排的全部提醒。
     *
     * 参数 `items` = `[{at, title, body}]`，`at` 是绝对时刻（epoch ms）。
     * 顺序：滤掉过期的 → 排序 → 落盘 → 整段取消 → 逐条重排。
     * **落盘要排在取消之前**：落盘失败也比留下一个"清单对不上闹钟"的状态好。
     */
    @PluginMethod
    public void sync(PluginCall call) {
        Context ctx = getContext();
        JSArray raw = call.getArray("items");
        long now = System.currentTimeMillis();

        List<ReminderScheduler.Item> items = new ArrayList<>();
        if (raw != null) {
            for (int i = 0; i < raw.length(); i++) {
                JSONObject o = raw.optJSONObject(i);
                if (o == null) continue;
                long at = o.optLong("at", 0L);
                // 过期的排上去只会立刻响一次，把用户吓一跳。JS 那边已经滤过一遍，
                // 这里是第二道 —— 两边算出的"现在"可能差几百毫秒。
                if (at <= now) continue;
                items.add(new ReminderScheduler.Item(at, o.optString("title", ""), o.optString("body", "")));
            }
        }
        items.sort(Comparator.comparingLong(it -> it.at));

        // 码位是有限的，超出的排不上就别留在清单里（下次进 App 会重排）
        if (items.size() > ReminderScheduler.SLOT_COUNT) {
            items = new ArrayList<>(items.subList(0, ReminderScheduler.SLOT_COUNT));
        }

        ReminderScheduler.ensureChannel(ctx);
        ReminderScheduler.writeItems(ctx, items);
        ReminderScheduler.cancelSlots(ctx);

        for (int i = 0; i < items.size(); i++) {
            ReminderScheduler.Item it = items.get(i);
            ReminderScheduler.schedule(ctx, i, it.at, it.title, it.body);
        }

        JSObject ret = new JSObject();
        ret.put("count", items.size());
        call.resolve(ret);
    }

    /** 全部取消并清空清单。用户在设置里关掉开关、或退出登录时走这里 */
    @PluginMethod
    public void cancelAll(PluginCall call) {
        Context ctx = getContext();
        ReminderScheduler.cancelSlots(ctx);
        ReminderScheduler.clearItems(ctx);
        call.resolve();
    }

    /* ────────────────────────── 权限 ────────────────────────── */

    /** 查状态，不弹任何框。设置页每次进来复查一遍用 */
    @PluginMethod
    public void getPermission(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("notifications", notificationsEnabled(ctx));
        ret.put("exact", canScheduleExact(ctx));
        call.resolve(ret);
    }

    /**
     * 申请通知权限，回 `{ granted }`。
     *
     * ⚠️ **`requestPermissionForAlias` 必须跑在主线程上。** 它内部走的是
     *    `ActivityCompat.requestPermissions`，而 Capacitor 的插件方法跑在
     *    `HandlerThread("CapacitorPlugins")` 那条**后台**线程上。不 runOnUiThread
     *    的话轻则回调不来、重则直接崩 —— 这是真机上要第一个验的点。
     */
    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        Context ctx = getContext();

        // Android 13 以下没有 POST_NOTIFICATIONS 这个运行时权限，通知默认就是开的。
        // 别去申请一个系统根本不认识的权限，直接回真实状态。
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", notificationsEnabled(ctx));
            call.resolve(ret);
            return;
        }

        AppCompatActivity act = getActivity();
        if (act == null) {
            call.reject("窗口已经不在了，请重新打开 App 再试");
            return;
        }
        act.runOnUiThread(() ->
                requestPermissionForAlias(NOTIFICATIONS, call, "notificationsPermissionCallback"));
    }

    @PermissionCallback
    private void notificationsPermissionCallback(PluginCall call) {
        // 用户可能只是把通知总开关关了（权限给了但 areNotificationsEnabled() 仍是 false），
        // 所以一律回查一遍真实状态，而不是直接把 result 当答案。
        JSObject ret = new JSObject();
        ret.put("granted", notificationsEnabled(getContext()));
        call.resolve(ret);
    }

    /** 直达本应用的通知设置页。权限被拒后引导用户去开 */
    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
        openSystemPage(call, intent);
    }

    /** 本应用的系统详情页。vivo / OriginOS 的"自启动""后台运行"就在那儿 */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName()));
        openSystemPage(call, intent);
    }

    /**
     * 启动权限自检：一次把三项能**查询**的状态带回去。
     *
     *   · notifications   —— 通知总开关（含 Android 13 的运行时权限）
     *   · exact           —— 能不能排精确闹钟
     *   · batteryOptimized —— 是否还受电池优化限制（true = 被限制，需要引导）
     *
     * 「自启动」查不到 —— 各家 ROM 的开关位置和实现都不一样，只能靠引导用户
     * 去系统页手动开，见 JS 侧 PermissionGate。
     */
    @PluginMethod
    public void getSystemStatus(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("notifications", notificationsEnabled(ctx));
        ret.put("exact", canScheduleExact(ctx));
        ret.put("batteryOptimized", isBatteryOptimized(ctx));
        call.resolve(ret);
    }

    /** 是否还在电池优化白名单之外（true = 被限制，闹钟可能被系统清掉） */
    private boolean isBatteryOptimized(Context ctx) {
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        if (pm == null) return false;
        return !pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
    }

    /**
     * 弹系统对话框请求「忽略电池优化」。
     *
     * 用 `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` 直达对话框；个别 ROM 不认这个
     * action（或需要额外权限），回退到本应用详情页，让用户自己在「电池」里改。
     */
    @PluginMethod
    public void requestIgnoreBatteryOptimizations(PluginCall call) {
        Context ctx = getContext();
        try {
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + ctx.getPackageName()));
            ctx.startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + ctx.getPackageName()));
            openSystemPage(call, fallback);
        }
    }

    /* ────────────────────────── 测试 ────────────────────────── */

    /**
     * 排一条 10 秒后的提醒，让用户当场看到效果。
     *
     * 故意走**和正式提醒完全一样的路径**（闹钟 → BroadcastReceiver → 通知），
     * 而不是直接 `notify()` 一下 —— 这样它顺带验了 receiver 注册、渠道重要性、
     * 小图标和通知权限，是排查"到点不响"时最有用的一个按钮。
     * 用的是末尾那个专用码位，不会被正式的清单挤掉；`sync` 整段重排时才会清掉它。
     */
    @PluginMethod
    public void notifyTest(PluginCall call) {
        Context ctx = getContext();
        ReminderScheduler.ensureChannel(ctx);
        ReminderScheduler.schedule(ctx, ReminderScheduler.CODE_TEST,
                System.currentTimeMillis() + TEST_DELAY_MS,
                "课程提醒测试", "看到这条，说明提醒能正常弹出来");
        call.resolve();
    }

    /* ────────────────────────── 内部 ────────────────────────── */

    private void openSystemPage(PluginCall call, Intent intent) {
        AppCompatActivity act = getActivity();
        if (act == null) {
            call.reject("窗口已经不在了，请重新打开 App 再试");
            return;
        }
        final Context ctx = getContext();
        // 从 Activity 之外起 Activity 必须带这个 flag
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        act.runOnUiThread(() -> {
            try {
                ctx.startActivity(intent);
                call.resolve();
            } catch (ActivityNotFoundException e) {
                // 个别定制系统裁掉了某个设置页，退回应用详情页 —— 用户在那儿也能找到
                Log.w(TAG, "打不开系统页面", e);
                call.reject("打不开系统设置，请到「设置 → 应用 → 本应用」里手动找");
            }
        });
    }

    /**
     * 通知到底能不能发出来。
     *
     * 两层：Android 13+ 的运行时权限，以及系统的通知总开关（用户在应用详情页里
     * 一关，权限给了也照样发不出去）。两个都得查，缺一个就会出现"权限显示已给、
     * 提醒就是不响"的怪事。
     */
    private static boolean notificationsEnabled(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        return NotificationManagerCompat.from(ctx).areNotificationsEnabled();
    }

    /**
     * 能不能排精确闹钟。
     *
     * ⚠️ `canScheduleExactAlarms()` 是 **API 31（Android 12）才有**的方法，而 minSdk 29
     *    允许装到 Android 10/11 上 —— 少了上面这道版本闸，那两种机器一调就
     *    `NoSuchMethodError` **当场崩**（lint 的 NewApi 也会在打包时拦下来）。
     *
     * 低于 31 直接返回 true 是对的，不是"放行"：Android 12 之前没有"闹钟和提醒"这个
     * 开关，`setExactAndAllowWhileIdle` 本来就无条件可用。
     *
     * 真返回 false 时 `schedule()` 会退到不精确的闹钟。
     */
    private static boolean canScheduleExact(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        return am != null && am.canScheduleExactAlarms();
    }

    /*
     * 没有 handleOnDestroy：这个插件不持有线程、不持有流，闹钟和通知都归系统管。
     * （对比 NativeUpdaterPlugin 要关掉它自己的下载线程。）
     */
}
