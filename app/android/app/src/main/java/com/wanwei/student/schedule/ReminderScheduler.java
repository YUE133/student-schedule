package com.wanwei.student.schedule;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * 提醒的"排闹钟 / 弹通知"这一层，被三处共用：
 *
 *   · `NativeRemindersPlugin` —— JS 调进来的入口（重排、清空、测试）
 *   · `ReminderAlarmReceiver` —— 闹钟到点，弹通知
 *   · `ReminderBootReceiver`  —— 开机（和应用自更新）后，照落盘的清单重排
 *
 * 单独一个类就是为了让这三处**走同一套码位和同一套通知渠道**，而不是各写一份。
 *
 * ## 码位（request code）
 *
 * 排提醒用固定的一段码位 `0 .. SLOT_COUNT-1`，按清单顺序发下去；每次重排先**整段
 * 扫一遍取消**，再重新分配。之所以不用"递增计数器"，是因为取消一个闹钟必须拿一个
 * `filterEquals` 的 Intent 配上**同一个 requestCode** 去 `PendingIntent.getBroadcast`，
 * 而重启之后内存里的计数器早就没了 —— 只有固定段才能在开机后凭清单把旧的清干净。
 *
 * ⚠️ `PendingIntent` 的相等判断**不看 extras**，只看 requestCode + Intent 的
 *    `filterEquals` + flags。所以每个码位必须配一个**不同的** Intent 数据
 *    （下面用 `reminder://<码位>`），否则换标题重排时拿回来的还是旧对象。
 */
final class ReminderScheduler {

    private static final String TAG = "ReminderScheduler";

    private ReminderScheduler() {}

    /** SharedPreferences 文件名。存的是"排给原生看的绝对时刻清单" */
    static final String PREFS = "reminders";
    static final String KEY_ITEMS = "items";

    /**
     * 通知渠道 id。
     *
     * ⚠️ 里面那个 `_v1` **不是装饰**。渠道的重要性（importance）一经创建就不能再用
     *    代码改，用户若在系统里把它调低过，改多少遍代码都无效 —— 唯一的办法是换一个
     *    新的 channel id。所以要动重要性时，改的是这个版本号。
     */
    static final String CHANNEL_ID = "course_reminder_v1";

    /*
     * 渠道名和描述是用户会在系统「通知管理」里看到的文字，所以是中文。
     * 这里没走 strings.xml —— 和 NativeUpdaterPlugin 里那些 call.reject 的文案
     * 一样，本项目只有中文一种语言，多一层资源引用没有收益。
     */
    private static final String CHANNEL_NAME = "课程提醒";
    private static final String CHANNEL_DESC = "每节课开始前提醒你";

    static final String ACTION_FIRE = "com.wanwei.student.schedule.REMINDER_FIRE";
    static final String EXTRA_CODE = "code";
    static final String EXTRA_TITLE = "title";
    static final String EXTRA_BODY = "body";

    /**
     * 码位段大小。14 天窗口内最多也就几十节课，256 是留足了余量。
     * 最后一个码位专门留给设置页那个"测试提醒"，这样整段扫的时候能一起扫掉。
     */
    static final int CODE_TEST = 256;
    static final int SLOT_COUNT = CODE_TEST + 1;

    /** 清单里的一条。原生不需要知道它对应哪门课，只认这三样 */
    static final class Item {
        final long at;
        final String title;
        final String body;

        Item(long at, String title, String body) {
            this.at = at;
            this.title = title == null ? "" : title;
            this.body = body == null ? "" : body;
        }
    }

    /* ────────────────────────── 落盘 / 读回 ────────────────────────── */

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /**
     * 把清单落进 SharedPreferences。
     *
     * 为什么必须落盘：开机后系统把 AlarmManager 里的闹钟**全部清空**，而 Android 10+
     * 又不许后台启动 Activity（拉不起 MainActivity 让 JS 重算），原生这边也不懂课表。
     * 所以 JS 把算好的绝对时刻写在这里，开机后原生照着重排 —— 这是整个设计的接缝。
     */
    static void writeItems(Context ctx, List<Item> items) {
        JSONArray arr = new JSONArray();
        for (Item it : items) {
            JSONObject o = new JSONObject();
            try {
                o.put("at", it.at);
                o.put("title", it.title);
                o.put("body", it.body);
            } catch (JSONException e) {
                continue; // JSONObject.put 只在 key 为 null 时抛，key 是写死的，走不到这儿
            }
            arr.put(o);
        }
        prefs(ctx).edit().putString(KEY_ITEMS, arr.toString()).apply();
    }

    /** 读回清单。存坏了就当空的 —— 大不了下次打开 App 重排一遍 */
    static List<Item> readItems(Context ctx) {
        List<Item> out = new ArrayList<>();
        String raw = prefs(ctx).getString(KEY_ITEMS, null);
        if (raw == null || raw.isEmpty()) return out;
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                out.add(new Item(o.optLong("at", 0L), o.optString("title", ""), o.optString("body", "")));
            }
        } catch (JSONException e) {
            Log.w(TAG, "提醒清单解析失败，按空处理", e);
            out.clear();
        }
        return out;
    }

    static void clearItems(Context ctx) {
        prefs(ctx).edit().remove(KEY_ITEMS).apply();
    }

    /* ────────────────────────── 闹钟 ────────────────────────── */

    /**
     * 整段扫一遍，把所有码位上的闹钟取消掉。
     *
     * 用 `FLAG_NO_CREATE` 取 —— 没排过的码位会拿到 null，直接跳过，不会凭空造出一个
     * PendingIntent 来。停用开关后 `adb shell dumpsys alarm` 里一条都不剩，靠的就是它。
     */
    static void cancelSlots(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        for (int code = 0; code < SLOT_COUNT; code++) {
            PendingIntent pi = existingAlarm(ctx, code);
            if (pi != null) {
                am.cancel(pi);
                pi.cancel();
            }
        }
    }

    static void schedule(Context ctx, int code, long at, String title, String body) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = alarmIntent(ctx, code, title, body, PendingIntent.FLAG_UPDATE_CURRENT);
        try {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        } catch (SecurityException e) {
            /*
             * Android 12 起用户能在系统设置里把"闹钟和提醒"这个开关关掉，关掉之后
             * 排精确闹钟会抛 SecurityException。本项目同时声明了 SCHEDULE_EXACT_ALARM
             * （12 默认授予）和 USE_EXACT_ALARM（13+ 安装即授予），正常路径上不会走到这儿。
             * 但真走到这儿也别让提醒整个消失 —— 退到不精确的闹钟，差几分钟总比不响强。
             */
            Log.w(TAG, "精确闹钟被系统拒绝，退到不精确的", e);
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        }
    }

    private static Intent alarmRawIntent(Context ctx, int code) {
        Intent i = new Intent(ctx, ReminderAlarmReceiver.class);
        i.setAction(ACTION_FIRE);
        // 数据里带上码位：PendingIntent 的相等判断不看 extras，靠这个才区分得开
        i.setData(Uri.parse("reminder://" + code));
        return i;
    }

    private static PendingIntent alarmIntent(Context ctx, int code, String title, String body, int flag) {
        Intent i = alarmRawIntent(ctx, code);
        i.putExtra(EXTRA_CODE, code);
        i.putExtra(EXTRA_TITLE, title);
        i.putExtra(EXTRA_BODY, body);
        return PendingIntent.getBroadcast(ctx, code, i, flag | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent existingAlarm(Context ctx, int code) {
        return PendingIntent.getBroadcast(ctx, code, alarmRawIntent(ctx, code),
                PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
    }

    /* ────────────────────────── 通知 ────────────────────────── */

    /**
     * 建通知渠道，建过就跳过。
     *
     * `IMPORTANCE_HIGH` 是用户要的"通知栏弹窗"的关键 —— 只有高重要性才会横幅弹出。
     * 见 CHANNEL_ID 上那段关于"创建后改不了"的说明。
     */
    static void ensureChannel(Context ctx) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription(CHANNEL_DESC);
        ch.enableVibration(true);
        nm.createNotificationChannel(ch);
    }

    /** 到点了，把这一条弹出来。码位直接当通知 id 用 */
    static void notifyNow(Context ctx, int code, String title, String body) {
        ensureChannel(ctx);

        // Android 13 以下没有 POST_NOTIFICATIONS 这个运行时权限，别去查一个不存在的权限
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            Log.w(TAG, "没有通知权限，这条提醒被丢弃：" + title);
            return;
        }
        if (!NotificationManagerCompat.from(ctx).areNotificationsEnabled()) {
            Log.w(TAG, "通知总开关是关的，这条提醒被丢弃：" + title);
            return;
        }

        // 点通知就是打开 App。MainActivity 是 singleTask，重复点不会叠出好几个实例。
        Intent open = new Intent(ctx, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(ctx, code, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notify)   // ⚠️ 必须是单色 vector，见 ic_notify.xml
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setAutoCancel(true)
                .setContentIntent(tap);

        try {
            NotificationManagerCompat.from(ctx).notify(code, b.build());
        } catch (SecurityException e) {
            // 权限刚被用户在系统里收走。通知发不出去不是要处理的事，下次打开 App 会重查。
            Log.w(TAG, "发通知被拒", e);
        }
    }
}
