package com.wanwei.student.schedule;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * App 自己更新自己。JS 侧是 src/native/updater.ts。
 *
 * 为什么自己写而不是用社区插件（核实过实时 npm 数据）：
 *   · capacitor-android-install —— 最新版 0.0.1 预 alpha
 *   · @capawesome/capacitor-app-update —— 走的是 Google Play 的 In-App Updates，
 *     而本应用是从裸 IP 侧载的（装的时候还要手动允许"未知来源"），那条路必然
 *     失败在 Install Error(-6)
 * 反正"安装"这一步无论如何都得自己写，顺手把"读本机版本""下载"一起做了，
 * 也就不必再引 @capacitor/app 和 @capacitor/filesystem。
 *
 * ⚠️ **下载必须自己开线程**。Capacitor 的插件方法跑在一条**共享的**单线程上
 *    （Bridge 里 `HandlerThread("CapacitorPlugins")` + `taskHandler.post`），
 *    所有插件方法排队共用。要是让 download 在这条线程上同步跑完，用户在下载
 *    中途点"取消"时，cancelDownload 会排在整个 12 MB 后面 —— 等于没有取消。
 *
 * ⚠️ **不要在 install() 里用 `resolveActivity()` 预检**。Android 11+ 的包可见性
 *    会把它过滤成 null（"没有应用能处理这个 Intent"），而 `startActivity` 本身
 *    并不受那条过滤约束 —— 预检反而会把一件能成的事判死。try/catch
 *    ActivityNotFoundException 才是稳的。
 *
 * ⚠️ 装完这个 App 会被系统**杀掉**（PackageManager 要替换正在运行的包）。
 *    那是预期行为不是崩溃 —— JS 侧的文案已经提前说了，别当 bug 修。
 */
@CapacitorPlugin(name = "NativeUpdater")
public class NativeUpdaterPlugin extends Plugin {

    private static final String TAG = "NativeUpdater";

    /** 下载落点：`getCacheDir()/update/`。见下面 updateDir() 的说明 */
    private static final String DIR = "update";

    /** 每下这么多字节往 JS 报一次进度。12 MB 约 47 次，不会把 JS 桥灌满 */
    private static final long PROGRESS_STEP = 256 * 1024;

    /**
     * 下载线程。单线程是有意的：同时只允许一个下载，连点两下不会下两份。
     * 和 Capacitor 那条插件线程**不是**同一条。
     */
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    /** 用户点了"取消"。下载循环每读一块看一眼，所以是 volatile */
    private volatile boolean cancelRequested = false;

    /* ────────────────────────── 本机版本 / 安装权限 ────────────────────────── */

    @PluginMethod
    public void getInstalledInfo(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageManager pm = ctx.getPackageManager();
            PackageInfo info = packageInfo(pm, ctx.getPackageName());
            JSObject ret = new JSObject();
            ret.put("versionName", info.versionName == null ? "" : info.versionName);
            // 比版本一律用 versionCode —— 系统的安装器也只认它
            ret.put("versionCode", info.getLongVersionCode());
            call.resolve(ret);
        } catch (Exception e) {
            Log.e(TAG, "读本机版本失败", e);
            call.reject("读不到本机版本信息");
        }
    }

    /**
     * 有没有"安装未知应用"的权限。
     *
     * ⚠️ 这**不是**运行时权限：不调 requestPermissions、不会弹系统框，
     *    它对应设置里的一个开关，所以只查、不申请。API 26+ 就有这个方法，
     *    而本应用 minSdk 29，不用做版本判断。
     */
    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getContext().getPackageManager().canRequestPackageInstalls());
        call.resolve(ret);
    }

    /** 直达本应用的"安装未知应用"开关，省得用户自己在设置里翻 */
    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        final Context ctx = getContext();
        final String pkg = ctx.getPackageName();
        AppCompatActivity act = getActivity();
        if (act == null) {
            call.reject("窗口已经不在了，请重新打开 App 再试");
            return;
        }

        act.runOnUiThread(() -> {
            Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + pkg));
            try {
                ctx.startActivity(intent);
                call.resolve();
            } catch (ActivityNotFoundException e) {
                // 个别定制系统没有这个页面，退回应用详情页 —— 用户在那儿也能找到
                Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg));
                try {
                    ctx.startActivity(fallback);
                    call.resolve();
                } catch (ActivityNotFoundException e2) {
                    call.reject("打不开系统设置，请手动到「设置 → 应用 → 安装未知应用」里允许本应用");
                }
            }
        });
    }

    /* ────────────────────────────── 下载 ────────────────────────────── */

    /**
     * 下载安装包。**方法本身立刻返回**，真正的传输在 io 线程上跑，
     * 结束后才 resolve —— 这样插件线程始终空闲，取消才来得及。
     *
     * 参数：url / fileName / sha256 / size（字节）。
     * 成功回 `{ path }`；用户取消回 `{ cancelled: true }`。
     */
    @PluginMethod
    public void download(final PluginCall call) {
        final String url = call.getString("url");
        final String rawName = call.getString("fileName");
        final String sha256 = call.getString("sha256");
        final Double sizeArg = call.getDouble("size");
        final long expectedSize = sizeArg == null ? -1L : sizeArg.longValue();

        if (url == null || rawName == null || sha256 == null || sha256.isEmpty()) {
            call.reject("下载参数不完整");
            return;
        }
        // 文件名来自网上那份清单，不信任它。正常只可能是 wanwei-student-schedule.apk
        final String fileName = new File(rawName).getName();
        if (!fileName.equals(rawName) || fileName.isEmpty() || fileName.startsWith(".")) {
            call.reject("安装包文件名不合法");
            return;
        }

        cancelRequested = false;

        io.execute(() -> {
            try {
                runDownload(url, fileName, sha256, expectedSize, call);
            } catch (Exception e) {
                Log.e(TAG, "下载失败", e);
                call.reject("下载失败：" + e.getMessage());
            }
        });
    }

    private void runDownload(String url, String fileName, String sha256, long expectedSize, PluginCall call) throws Exception {
        File dir = updateDir();
        File part = new File(dir, fileName + ".part");
        File target = new File(dir, fileName);

        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setInstanceFollowRedirects(true);
            conn.connect();

            int status = conn.getResponseCode();
            if (status < 200 || status >= 300) {
                call.reject("下载失败：服务器返回 " + status);
                return;
            }

            long total = conn.getContentLengthLong();
            if (expectedSize > 0 && total > 0 && total != expectedSize) {
                call.reject("服务器上的安装包大小对不上（" + total + " / " + expectedSize + " 字节），可能正在发布中，请稍后再试");
                return;
            }

            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[64 * 1024];
            long received = 0;
            long lastNotified = 0;

            try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                int n;
                while ((n = in.read(buf)) > 0) {
                    if (cancelRequested) {
                        out.close();
                        part.delete();
                        JSObject ret = new JSObject();
                        ret.put("cancelled", true);
                        call.resolve(ret);
                        return;
                    }
                    out.write(buf, 0, n);
                    md.update(buf, 0, n);
                    received += n;
                    if (received - lastNotified >= PROGRESS_STEP) {
                        lastNotified = received;
                        emitProgress(received, total > 0 ? total : expectedSize);
                    }
                }
                out.flush();
            }

            if (cancelRequested) {
                part.delete();
                JSObject ret = new JSObject();
                ret.put("cancelled", true);
                call.resolve(ret);
                return;
            }

            // 先验完整、再改名。这样 .part 里那个残包永远不会变成"可安装文件"
            if (expectedSize > 0 && received != expectedSize) {
                part.delete();
                call.reject("安装包不完整（" + received + " / " + expectedSize + " 字节），请重试");
                return;
            }
            String actual = hex(md.digest());
            if (!actual.equalsIgnoreCase(sha256)) {
                part.delete();
                call.reject("安装包校验没通过，可能传输中被改动或截断了，请重试");
                return;
            }

            // renameTo 在目标已存在时可能失败，先清掉上一个版本
            if (target.exists() && !target.delete()) {
                part.delete();
                call.reject("清不掉上一次下载的安装包，请重试");
                return;
            }
            if (!part.renameTo(target)) {
                part.delete();
                call.reject("下载完成了，但保存到本地失败，请重试");
                return;
            }

            emitProgress(received, received);
            JSObject ret = new JSObject();
            ret.put("path", target.getAbsolutePath());
            call.resolve(ret);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** 取消正在进行的下载。立刻 resolve —— 真正的收尾在下一次循环检查里做 */
    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelRequested = true;
        call.resolve();
    }

    /**
     * 上次下载好、还没装上的包还在不在。
     *
     * 用途：用户在系统安装器里按了返回，回到 App 不该显示"还没下载"让他重下 12 MB。
     * 只比体积、不重算 SHA-256 —— 包在下载完成时已经验过一次了，这里要的是快。
     * 找不到（没下过 / 系统的缓存被清过 / 体积对不上）就回 `{ path: null }`。
     */
    @PluginMethod
    public void getPendingPackage(PluginCall call) {
        String fileName = call.getString("fileName");
        if (fileName == null || fileName.isEmpty()) {
            call.reject("缺少文件名");
            return;
        }
        Double sizeArg = call.getDouble("size");
        long expectedSize = sizeArg == null ? -1L : sizeArg.longValue();

        File f = new File(updateDir(), new File(fileName).getName());
        JSObject ret = new JSObject();
        if (f.isFile() && (expectedSize <= 0 || f.length() == expectedSize)) {
            ret.put("path", f.getAbsolutePath());
        }
        call.resolve(ret);
    }

    /* ────────────────────────────── 安装 ────────────────────────────── */

    @PluginMethod
    public void install(PluginCall call) {
        String path = call.getString("path");
        if (path == null || path.isEmpty()) {
            call.reject("缺少安装包路径");
            return;
        }
        final File apk = new File(path);
        if (!apk.isFile()) {
            call.reject("安装包不见了（系统的缓存可能被清理过），请重新下载");
            return;
        }

        final Context ctx = getContext();
        final AppCompatActivity act = getActivity();
        if (act == null) {
            call.reject("窗口已经不在了，请重新打开 App 再试");
            return;
        }

        final Uri uri;
        try {
            uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
        } catch (IllegalArgumentException e) {
            // "Failed to find configured root" —— file_paths.xml 和这里给的目录对不上。
            // 这是最典型的配置型失败，错误信息要指得准，别让它变成一句"安装失败"
            Log.e(TAG, "FileProvider 找不到匹配的根目录，检查 res/xml/file_paths.xml", e);
            call.reject("安装包所在的目录没有配置好，请联系开发者");
            return;
        }

        act.runOnUiThread(() -> {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                ctx.startActivity(intent);
                call.resolve();
            } catch (ActivityNotFoundException e) {
                call.reject("没有找到能安装应用的界面，请到文件管理器里手动打开下载好的安装包");
            }
        });
    }

    /* ────────────────────────────── 内部 ────────────────────────────── */

    /**
     * `getCacheDir()/update/`，没有就建。
     *
     * ⚠️ 落点选 cacheDir 而不是 filesDir / externalFilesDir：
     *    · `res/xml/file_paths.xml` 里**已经有** `<cache-path name="my_cache_images" path="." />`，
     *      `path="."` 覆盖整个 cacheDir —— **那个文件一个字都不用改**；
     *    · filesDir 得去补一条 `<files-path>`；
     *    · externalFilesDir 在 API 29+ 的 scoped storage 下不可写（minSdk 29，必踩）。
     *    代价是 cacheDir 在系统低内存时可能被清 —— install() 里 catch 住了文件不见的情况。
     */
    private File updateDir() {
        File dir = new File(getContext().getCacheDir(), DIR);
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IllegalStateException("建不了下载目录");
        }
        return dir;
    }

    private void emitProgress(long received, long total) {
        JSObject o = new JSObject();
        o.put("received", received);
        o.put("total", total);
        notifyListeners("progress", o);
    }

    private static String hex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b));
        }
        return sb.toString();
    }

    /** `PackageInfoFlags` 是 API 33 才有的，minSdk 29 得留一条老路 */
    @SuppressWarnings("deprecation")
    private static PackageInfo packageInfo(PackageManager pm, String pkg) throws PackageManager.NameNotFoundException {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(0));
        }
        return pm.getPackageInfo(pkg, 0);
    }

    @Override
    protected void handleOnDestroy() {
        cancelRequested = true;
        io.shutdown();
        super.handleOnDestroy();
    }
}
