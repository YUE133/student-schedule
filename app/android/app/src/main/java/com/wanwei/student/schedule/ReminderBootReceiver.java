package com.wanwei.student.schedule;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import java.util.ArrayList;
import java.util.List;

/**
 * 开机（或本应用被更新）之后，把闹钟重新排上。
 *
 * ⚠️ **这个类存在的唯一理由**：Android 重启会清空 AlarmManager 里所有闹钟，而官方那个
 *    `@capacitor/local-notifications` 在 Android 上不做重启恢复，它的 PendingIntent
 *    标识又是私有的 —— 外部 receiver 根本没法替它重排。对课程提醒来说"重启后照常响"
 *    是刚需（学生晚上关机充电，第二天早上的课就没了），所以这一套才自己写。
 *
 * ⚠️ 为什么是"照着清单重排"而不是"打开 App 让 JS 重算"：Android 10+ 禁止后台启动
 *    Activity，开机时拉不起 MainActivity；而且这时候用户多半还没解锁，就算拉起来也是
 *    白搭。清单是 JS 每次进 App 时算好落进 SharedPreferences 的（见 ReminderScheduler.writeItems）。
 *
 * 收两个广播：开机完成，以及本应用被覆盖安装（装新版本同样会清掉闹钟）。
 */
public class ReminderBootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
                && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            return;
        }

        long now = System.currentTimeMillis();
        List<ReminderScheduler.Item> all = ReminderScheduler.readItems(context);

        // 关机这段时间里已经过去的那些直接丢掉，免得一开机哗啦弹一串补课提醒。
        // 清单本来就是按时间升序存的，所以到了码位上限就停手 —— 留下的一定是最早的几节。
        List<ReminderScheduler.Item> future = new ArrayList<>();
        for (ReminderScheduler.Item it : all) {
            if (it.at <= now) continue;
            future.add(it);
            if (future.size() >= ReminderScheduler.SLOT_COUNT) break;
        }

        ReminderScheduler.cancelSlots(context);
        for (int i = 0; i < future.size(); i++) {
            ReminderScheduler.Item it = future.get(i);
            ReminderScheduler.schedule(context, i, it.at, it.title, it.body);
        }

        // 把清单收敛成"还排着的那几条"，下次开机不用再滤一遍过期项
        ReminderScheduler.writeItems(context, future);

        /*
         * 开机 / 覆盖安装后，用户开过「后台常驻」就把前台服务拉回来。
         *
         * Android 15 起，开机广播启动前台服务要挑类型：specialUse 不在被禁的
         * 那几类里（被禁的是 dataSync / camera / mediaPlayback / phoneCall /
         * mediaProjection / microphone），所以这里合规。
         * 个别 ROM 仍然会拦，KeepAliveService.start() 已经吞掉异常 ——
         * 拦了就等用户下次打开 App 时由 MainActivity 再拉一次。
         */
        if (KeepAliveService.isEnabled(context)) {
            KeepAliveService.start(context);
        }
    }
}
