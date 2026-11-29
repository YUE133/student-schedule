package com.wanwei.student.schedule;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 「后台常驻」开关的 JS 面。JS 侧是 `src/native/keepAlive.ts`，
 * 真正的常驻逻辑在 `KeepAliveService`。
 *
 * 方法：查状态、开 / 关、请系统把本应用从电池优化里放出来，外加站内信轮询要用的
 * 三样 —— 同步登录凭据、汇报前后台、撤掉新消息通知。
 *
 * ⚠️ 电池优化这一项是**系统对话框**，不是我们自己的开关 —— 用户点允许之前
 *    返回值一直是 false。JS 那边在 `requestIgnoreBattery()` 返回后会重新
 *    `getState()`，不能拿自己的乐观值当结果。
 *
 * ⚠️ `syncSession` 里的 token 是**会话令牌**，只写进应用私有的 SharedPreferences，
 *    不出设备、不落日志。退出登录时 JS 会传空串，这里顺手清掉。
 */
@CapacitorPlugin(name = "NativeKeepAlive")
public class NativeKeepAlivePlugin extends Plugin {

    private static final String TAG = "NativeKeepAlive";

    @PluginMethod
    public void getState(PluginCall call) {
        call.resolve(state(getContext()));
    }

    @PluginMethod
    public void setEnabled(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("缺少 enabled");
            return;
        }
        Context ctx = getContext();
        KeepAliveService.apply(ctx, enabled);

        JSObject ret = state(ctx);
        // startForegroundService 是异步的，onCreate 未必已经跑完。
        // 用户刚点开的时候按「开」回报，避免开关自己弹回去；真正的 running
        // 下一次进页面时会由 getState() 修正。
        if (enabled) ret.put("running", true);
        call.resolve(ret);
    }

    /**
     * 请求忽略电池优化。
     *
     * 先试「直接弹本应用的对话框」（一步到位）；个别国产 ROM 没有这个页面，
     * 退到电池优化列表，让用户自己在里面找。
     */
    @PluginMethod
    public void requestIgnoreBattery(PluginCall call) {
        Context ctx = getContext();
        if (isIgnoringBattery(ctx)) {
            call.resolve(state(ctx));
            return;
        }

        try {
            Intent direct = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            direct.setData(Uri.parse("package:" + ctx.getPackageName()));
            direct.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(direct);
        } catch (ActivityNotFoundException | SecurityException e) {
            Log.w(TAG, "没有直接授权页，退到电池优化列表", e);
            try {
                Intent list = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                list.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(list);
            } catch (ActivityNotFoundException | SecurityException e2) {
                Log.w(TAG, "连电池优化列表都打不开", e2);
            }
        }

        // 系统对话框是异步的，这一次只回报「已经跳过去了」。JS 会在页面回来时重查
        call.resolve(state(ctx));
    }

    /**
     * 把当前会话的 token 和接口根地址交给常驻服务。
     *
     * - 登录 / 恢复会话后：JS 调一次，服务就能在后台拉站内信了；
     * - 退出登录 / 注销 / 会话失效：JS 传空 token，服务停止轮询并撤掉新消息通知。
     *
     * token 变了（换了账号）就把「已读到哪条」的水位清掉，避免把另一个账号的
     * 历史消息当成新的弹出来。水位用 -1 表示「下一次检查只记水位、不弹」。
     */
    @PluginMethod
    public void syncSession(PluginCall call) {
        String token = call.getString("token", "");
        String apiBase = call.getString("apiBase", "");
        Context ctx = getContext();

        SharedPreferences.Editor e = KeepAliveService.prefs(ctx).edit();
        String oldToken = KeepAliveService.prefs(ctx).getString(KeepAliveService.KEY_TOKEN, "");
        boolean changed = token == null || !token.equals(oldToken);
        e.putString(KeepAliveService.KEY_TOKEN, token == null ? "" : token);
        e.putString(KeepAliveService.KEY_API_BASE, apiBase == null ? "" : apiBase);
        if (changed) e.putLong(KeepAliveService.KEY_LAST_SEEN, -1L);
        e.apply();

        if (token != null && !token.isEmpty()) {
            KeepAliveService.pollNow(ctx);
        } else {
            KeepAliveService.clearMessageNotification(ctx);
        }
        call.resolve();
    }

    /**
     * App 在前台还是后台。前台时服务不弹新消息通知（用户就在应用里），
     * 切到后台时也**不推进**「已读到哪条」的水位，所以没读的消息仍会提醒。
     */
    @PluginMethod
    public void setAppVisible(PluginCall call) {
        Boolean visible = call.getBoolean("visible");
        if (visible == null) {
            call.reject("缺少 visible");
            return;
        }
        Context ctx = getContext();
        KeepAliveService.prefs(ctx).edit()
                .putBoolean(KeepAliveService.KEY_APP_VISIBLE, visible)
                .apply();
        if (!visible) KeepAliveService.pollNow(ctx);
        call.resolve();
    }

    /** 用户把消息读掉了，通知栏里那条也一起收走 */
    @PluginMethod
    public void clearMessageNotification(PluginCall call) {
        KeepAliveService.clearMessageNotification(getContext());
        call.resolve();
    }

    private static boolean isIgnoringBattery(Context ctx) {
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
    }

    private static JSObject state(Context ctx) {
        JSObject ret = new JSObject();
        ret.put("enabled", KeepAliveService.isEnabled(ctx));
        ret.put("running", KeepAliveService.isRunning());
        ret.put("ignoringBattery", isIgnoringBattery(ctx));
        return ret;
    }
}
