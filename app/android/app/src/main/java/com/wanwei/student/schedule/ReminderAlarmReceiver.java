package com.wanwei.student.schedule;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * 闹钟到点了，把这条提醒弹成通知。
 *
 * 它只做一件事：把 Intent 里那三样原样交给 `ReminderScheduler.notifyNow`。
 * 课表、周次、调休这些一概不懂 —— 那些在 JS 侧（`utils/reminders.ts`）就算完了。
 */
public class ReminderAlarmReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ReminderScheduler.ACTION_FIRE.equals(intent.getAction())) return;

        String title = intent.getStringExtra(ReminderScheduler.EXTRA_TITLE);
        if (title == null || title.isEmpty()) return;

        String body = intent.getStringExtra(ReminderScheduler.EXTRA_BODY);
        ReminderScheduler.notifyNow(context, intent.getIntExtra(ReminderScheduler.EXTRA_CODE, 0),
                title, body == null ? "" : body);
    }
}
