package com.wanwei.student.schedule;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * 「后台常驻」的常驻前台服务。
 *
 * ## 它到底解决什么问题
 *
 * 课程提醒本身走的是 `AlarmManager` + `ReminderAlarmReceiver`，进程被杀也会响。
 * 但国内定制系统（vivo / 小米 / OPPO / 华为）判定「一个 App 能不能在后台活着」时，
 * 看的是**有没有前台服务**：没有的话，应用一旦被清出最近任务，闹钟和广播都可能
 * 被厂商的后台管控一并拦掉。挂一个前台服务，等于主动告诉系统「我还在干活」，
 * 这是普通侧载应用能拿到的最强一层保活手段。
 *
 * 从 2.4 起它还多干一件事：**每隔几分钟拉一次站内信**，有新消息就弹一条通知。
 * 站内信本来只在打开 App 时拉，App 被清掉后就完全收不到；既然前台服务已经活着，
 * 顺手把这件事做了。轮询的凭据由 JS 侧通过 `NativeKeepAlivePlugin.syncSession`
 * 写进同一份 SharedPreferences（token 只在应用私有目录里，不上传任何地方）。
 *
 * 它**不是**不死之身：用户自己划掉、厂商的「强制停止」、省电模式都可能结束它，
 * 所以 UI 上写的是「更不容易被清掉」，不写「一定不被清掉」。
 *
 * ## 开关存在哪儿
 *
 * `SharedPreferences("keep_alive")` 里的 `enabled`。JS 侧（设置页的开关）通过
 * `NativeKeepAlivePlugin` 读写同一份；`MainActivity.onCreate` 和
 * `ReminderBootReceiver` 也直接读它 —— 这样「开机后要不要拉起来」不依赖 JS。
 *
 * ## 前台服务类型
 *
 * targetSdk 36，Android 14+ 要求声明类型。这里用 `specialUse`（清单里配了
 * `PROPERTY_SPECIAL_USE_FGS_SUBTYPE`）。它是唯一不需要「数据传输 / 播放媒体 /
 * 通话」这类具体业务理由的兜底类型；代价是上 Google Play 要人工说明用途，
 * 本项目侧载分发，不受影响。
 */
public class KeepAliveService extends Service {

    private static final String TAG = "KeepAliveService";

    /** 和 NativeKeepAlivePlugin 共用同一份偏好 */
    static final String PREFS = "keep_alive";
    static final String KEY_ENABLED = "enabled";

    /** 站内信轮询用。token / 接口根地址都由 JS 侧同步过来 */
    static final String KEY_TOKEN = "session_token";
    static final String KEY_API_BASE = "api_base";
    static final String KEY_LAST_SEEN = "last_seen_msg";
    static final String KEY_APP_VISIBLE = "app_visible";

    /** 常驻通知的 id。和课程提醒的码位段（0..256）、新消息通知的 id 错开 */
    static final int NOTIF_ID = 9001;
    /** 新消息通知。单独一个 id，新消息来一条覆盖一条，不堆一屏 */
    static final int MSG_NOTIF_ID = 9002;

    /**
     * 常驻通知渠道。`LOW` 重要性：不响、不震、不横幅，只在通知栏安静地占一行。
     * ⚠️ 和课程提醒一样，渠道建好之后重要性就改不了了，要改只能换 id。
     */
    static final String CHANNEL_ID = "keep_alive_v1";
    private static final String CHANNEL_NAME = "后台常驻";
    private static final String CHANNEL_DESC = "让课程提醒和新消息更可靠，可随时关闭";

    /**
     * 新消息渠道。和课程提醒分开：班管的通知要能提醒到人，不该混在
     * 「课程提醒」的说明里，用户想单独关掉也有地方关。
     */
    static final String MSG_CHANNEL_ID = "message_v1";
    private static final String MSG_CHANNEL_NAME = "站内消息";
    private static final String MSG_CHANNEL_DESC = "老师发来的新消息";

    /** 轮询间隔。站内信是低频的，5 分钟足够；再密只会白耗电 */
    private static final long POLL_PERIOD_MS = 5 * 60 * 1000L;

    static final String ACTION_START = "com.wanwei.student.schedule.KEEP_ALIVE_START";
    static final String ACTION_STOP = "com.wanwei.student.schedule.KEEP_ALIVE_STOP";
    static final String ACTION_POLL = "com.wanwei.student.schedule.KEEP_ALIVE_POLL";

    /** 进程内标记，`getState()` 用它区分「开关开着但服务被系统结束了」 */
    private static volatile boolean running = false;

    private ScheduledExecutorService poller;

    static boolean isRunning() {
        return running;
    }

    /* ────────────────────────── 开关 ────────────────────────── */

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean isEnabled(Context ctx) {
        return prefs(ctx).getBoolean(KEY_ENABLED, false);
    }

    static void setEnabled(Context ctx, boolean on) {
        prefs(ctx).edit().putBoolean(KEY_ENABLED, on).apply();
    }

    /**
     * 拉起服务。
     *
     * 两个坑都吞掉、只记日志，不让调用方炸：
     *  - Android 12+ 后台启动前台服务会抛 `ForegroundServiceStartNotAllowedException`
     *    （开机广播那条路径在个别机型上会撞上）；
     *  - Android 14+ 类型声明不对也会抛 SecurityException。
     * 一旦失败，就是这一次没常驻，用户下次打开 App 会再试一遍。
     */
    static void start(Context ctx) {
        try {
            ContextCompat.startForegroundService(ctx, new Intent(ctx, KeepAliveService.class));
        } catch (Exception e) {
            Log.w(TAG, "前台服务启动失败，本次不常驻", e);
        }
    }

    static void stop(Context ctx) {
        try {
            ctx.stopService(new Intent(ctx, KeepAliveService.class));
        } catch (Exception e) {
            Log.w(TAG, "停止前台服务失败", e);
        }
    }

    /** 用户在 UI 上开 / 关：写偏好 + 立刻拉起 / 停掉 */
    static void apply(Context ctx, boolean on) {
        setEnabled(ctx, on);
        if (on) {
            start(ctx);
        } else {
            stop(ctx);
        }
    }

    /**
     * 让正在跑的服务立刻拉一次站内信。
     *
     * JS 在「登录 / 退出 / App 切到后台」时调一下。服务没在跑时这条 Intent
     * 是空转（`startService` 会把它拉起来，随后 onStartCommand 发现开关关着就
     * 自己停掉），不会留下副作用。
     */
    static void pollNow(Context ctx) {
        // 常驻没开：这条 Intent 会把服务拉起来、闪一下前台通知再自杀。
        // 用户明确关掉了这个功能，不该有这一下。
        if (!isEnabled(ctx)) return;
        try {
            Intent i = new Intent(ctx, KeepAliveService.class);
            i.setAction(ACTION_POLL);
            ctx.startService(i);
        } catch (Exception e) {
            Log.w(TAG, "触发即时检查失败", e);
        }
    }

    /** 用户把消息读掉了 / 退出了登录：把那条新消息通知收走 */
    static void clearMessageNotification(Context ctx) {
        try {
            NotificationManagerCompat.from(ctx).cancel(MSG_NOTIF_ID);
        } catch (Exception e) {
            Log.w(TAG, "撤掉新消息通知失败", e);
        }
    }

    /* ────────────────────────── Service 生命周期 ────────────────────────── */

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        ensureChannel(this);
        ensureMsgChannel(this);
        try {
            startForeground(NOTIF_ID, buildNotification(this));
        } catch (Exception e) {
            // Android 13 起通知权限被关时，部分机型会在这里抛；服务仍会活着，只是没通知
            Log.w(TAG, "前台通知未能挂上", e);
        }

        // 单线程就够：一次 HTTP + 一次通知，串行反而不会在服务销毁时留下并行请求
        poller = Executors.newSingleThreadScheduledExecutor();
        poller.scheduleWithFixedDelay(this::pollMessagesSafely, 0, POLL_PERIOD_MS, TimeUnit.MILLISECONDS);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            // 通知上的「关闭常驻」：把偏好也改掉，下次进设置页看到的就是关
            setEnabled(this, false);
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }
        // 被系统杀掉后自动回来。偏好里是关的话，就别自己爬起来了
        if (!isEnabled(this)) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }

        // 「立刻检查一次」：登录完成、退出登录、App 切到后台时由 JS 触发。
        // 它在独立线程里跑，不阻塞 onStartCommand。
        if (intent != null && ACTION_POLL.equals(intent.getAction()) && poller != null) {
            poller.execute(this::pollMessagesSafely);
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        if (poller != null) {
            poller.shutdownNow();
            poller = null;
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /* ────────────────────────── 站内信轮询 ────────────────────────── */

    /**
     * 定时任务的入口。
     *
     * 任何异常都只记日志：前台服务里抛出去会让整个服务挂掉，
     * 而「这次没拉到消息」完全不值得这个代价。
     */
    private void pollMessagesSafely() {
        try {
            pollMessages();
        } catch (Exception e) {
            Log.w(TAG, "检查新消息失败", e);
        }
    }

    private void pollMessages() throws Exception {
        SharedPreferences p = prefs(this);
        String token = p.getString(KEY_TOKEN, "");
        String base = p.getString(KEY_API_BASE, "");
        if (token.isEmpty() || base.isEmpty()) return;

        /*
         * App 正在前台时不弹通知 —— 用户就在应用里，课程提醒那套「横幅」会显得多余；
         * 而且这一刻 JS 自己刚拉过消息。**也不推进 last_seen**，这样用户切到后台后
         * 下一次检查仍会把这段时间里没读的消通知出来。
         */
        if (p.getBoolean(KEY_APP_VISIBLE, false)) return;

        JSONObject body = fetchMessages(base, token);
        if (body == null) return;

        JSONArray items = body.optJSONArray("items");
        int unread = body.optInt("unread", 0);
        if (items == null) return;

        long maxId = 0;
        List<JSONObject> fresh = new ArrayList<>();
        long lastSeen = p.getLong(KEY_LAST_SEEN, -1L);

        for (int i = 0; i < items.length(); i++) {
            JSONObject m = items.optJSONObject(i);
            if (m == null) continue;
            long id = m.optLong("id", 0L);
            if (id > maxId) maxId = id;
            boolean read = !m.optString("readAt", "null").equals("null")
                    && !m.optString("readAt", "").isEmpty();
            if (lastSeen >= 0 && id > lastSeen && !read) fresh.add(m);
        }

        if (unread <= 0) clearMessageNotification(this);

        if (lastSeen < 0) {
            // 第一次同步（刚登录 / 刚打开常驻）：只记下水位，不把历史消息一次性弹出来
            p.edit().putLong(KEY_LAST_SEEN, maxId).apply();
            return;
        }

        // 水位只前进不后退。服务被系统打断、消息被删掉都不会让旧消息重复提醒
        if (maxId > lastSeen) p.edit().putLong(KEY_LAST_SEEN, maxId).apply();

        if (!fresh.isEmpty()) notifyMessages(fresh);
    }

    /** GET /api/messages。401 / 非 200 / 网络不通都返回 null，交给下一次检查 */
    private static JSONObject fetchMessages(String base, String token) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(base + "/api/messages");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(15000);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Accept", "application/json");

            int code = conn.getResponseCode();
            if (code != 200) {
                // 401 说明会话过期了，JS 下次启动会处理；这里不弹任何东西
                Log.i(TAG, "拉取消息返回 " + code + "，本次跳过");
                return null;
            }

            InputStream in = conn.getInputStream();
            StringBuilder sb = new StringBuilder();
            try (BufferedReader r = new BufferedReader(
                    new InputStreamReader(in, StandardCharsets.UTF_8))) {
                String line;
                while ((line = r.readLine()) != null) sb.append(line);
            }
            return new JSONObject(sb.toString());
        } catch (Exception e) {
            Log.w(TAG, "拉取消息失败", e);
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /* ────────────────────────── 通知 ────────────────────────── */

    private static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, CHANNEL_NAME,
                NotificationManager.IMPORTANCE_LOW);
        ch.setDescription(CHANNEL_DESC);
        ch.setShowBadge(false);
        ch.enableVibration(false);
        nm.createNotificationChannel(ch);
    }

    private static void ensureMsgChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(MSG_CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(MSG_CHANNEL_ID, MSG_CHANNEL_NAME,
                NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription(MSG_CHANNEL_DESC);
        ch.enableVibration(true);
        nm.createNotificationChannel(ch);
    }

    /**
     * 新消息通知。多条并成一条，标题写条数，正文给最新那条。
     *
     * `fresh` 按接口顺序（id 倒序）传进来，第一条就是最新的。
     */
    private void notifyMessages(List<JSONObject> fresh) {
        ensureMsgChannel(this);

        // 和课程提醒同一套闸门：没有通知权限就静默丢弃，不反复打扰用户
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ContextCompat.checkSelfPermission(this, android.Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            Log.w(TAG, "没有通知权限，新消息通知被丢弃");
            return;
        }
        if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) {
            Log.w(TAG, "通知总开关是关的，新消息通知被丢弃");
            return;
        }

        JSONObject latest = fresh.get(0);
        String title = clip(latest.optString("title", "新消息"), 40);
        String text = clip(latest.optString("body", ""), 120);

        String notifTitle;
        if (fresh.size() == 1) {
            notifTitle = "新消息：" + title;
        } else {
            notifTitle = "有 " + fresh.size() + " 条新消息";
            text = "最新：" + title + (text.isEmpty() ? "" : "　" + text);
        }

        // 点通知就是打开 App。MainActivity 是 singleTask，重复点不会叠出好几个实例
        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(this, MSG_NOTIF_ID, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, MSG_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(notifTitle)
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setAutoCancel(true)
                .setContentIntent(tap);

        try {
            NotificationManagerCompat.from(this).notify(MSG_NOTIF_ID, b.build());
        } catch (SecurityException e) {
            // 权限刚被用户在系统里收走。下次检查会重试，不用在这里做别的
            Log.w(TAG, "新消息通知被拒", e);
        }
    }

    private static String clip(String s, int max) {
        if (s == null) return "";
        String t = s.replace('\n', ' ').trim();
        return t.length() <= max ? t : t.substring(0, max - 1) + "…";
    }

    private Notification buildNotification(Context ctx) {
        Intent open = new Intent(ctx, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(ctx, NOTIF_ID, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent stop = new Intent(ctx, KeepAliveService.class);
        stop.setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(ctx, NOTIF_ID + 1, stop,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        return new NotificationCompat.Builder(ctx, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("万维学生课程表正在后台运行")
                .setContentText("课程提醒和新消息会更可靠，不需要时可在设置里关闭")
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setOngoing(true)
                .setShowWhen(false)
                .setOnlyAlertOnce(true)
                .setContentIntent(tap)
                .addAction(0, "关闭常驻", stopPi)
                .build();
    }
}
