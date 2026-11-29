package com.wanwei.student.schedule;

import android.os.Bundle;
import android.webkit.WebSettings;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /**
     * 注册自写的四个插件：`NativeUpdaterPlugin`（App 自更新）、
     * `NativeRemindersPlugin`（课前提醒）、`NativeFilesPlugin`（导出 Excel 落盘）、
     * `NativeKeepAlivePlugin`（后台常驻开关）。
     *
     * ⚠️ **都必须在 `super.onCreate()` 之前**。`registerPlugin` 只是往 `bridgeBuilder`
     *    里塞一个类，而 `bridgeBuilder.create()` 是在 `BridgeActivity.onCreate` 内部
     *    调的（它调 `load()`）—— 等 super 返回时插件表早就定下来了，之后再注册
     *    一点用都没有，JS 侧 `isPluginAvailable(...)` 会是 false。
     *    Capacitor 官方文档里对自定义插件的写法也是这一段放在 super 前面。
     */
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeUpdaterPlugin.class);
        registerPlugin(NativeRemindersPlugin.class);
        registerPlugin(NativeFilesPlugin.class);
        registerPlugin(NativeKeepAlivePlugin.class);
        super.onCreate(savedInstanceState);

        /*
         * 关掉 WebView 自带的缩放（双指捏合、缩放控件）。
         *
         * 主闸其实是 index.html 里的 viewport（maximum-scale=1 / user-scalable=no），
         * 这里再关一次是因为 WebView 的缩放开关**不受页面 meta 约束**：只要
         * supportZoom 还是 true，个别机型仍然能捏合放大，把界面撑成一团。
         * 页面里的翻卡、抽屉手势走的是 touch 事件，不受这三行影响。
         */
        if (bridge != null && bridge.getWebView() != null) {
            WebSettings ws = bridge.getWebView().getSettings();
            ws.setSupportZoom(false);
            ws.setBuiltInZoomControls(false);
            ws.setDisplayZoomControls(false);
        }

        /*
         * 用户开过「后台常驻」，就把服务拉起来。
         *
         * 为什么要在每次打开 App 时补一次：服务被厂商的清理 / 用户划掉之后，
         * START_STICKY 不一定能把它叫回来（国内 ROM 会直接取消重启），而用户
         * 下一次打开 App 是我们能确定「现在在前台、允许启动前台服务」的时机。
         * 关掉的情况下什么都不做 —— 偏好是唯一事实来源。
         */
        if (KeepAliveService.isEnabled(this)) {
            KeepAliveService.start(this);
        }
    }
}
