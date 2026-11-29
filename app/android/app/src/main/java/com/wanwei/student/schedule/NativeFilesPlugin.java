package com.wanwei.student.schedule;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 把一段文件内容存进系统「下载」目录。JS 侧是 src/native/files.ts，唯一用处是
 * 核对页的「导出 Excel」。
 *
 * 为什么自己写而不是引 @capacitor/filesystem：和 NativeUpdaterPlugin 是同一个理由
 * ——那个类的头部注释里写着「也就不必再引 @capacitor/app 和 @capacitor/filesystem」。
 * 而且这里真正的落点很明确（系统「下载」目录），自写 MediaStore 比对着官方插件的
 * Directory 枚举试参数直接。
 *
 * ⚠️ **走 MediaStore，不碰 File 路径**。minSdk 29（Android 10）起就是 scoped storage
 *    （Android 10 上按理还能用 requestLegacyExternalStorage 退避，但那只有 targetSdk ≤ 29
 *    才认，本项目 targetSdk 36，所以 10 和 11+ 一样是强制的），往 /sdcard/Download 直接
 *    new FileOutputStream 会 EACCES。MediaStore 插一行、系统给 Uri，**不需要任何存储权限**
 *    —— 自己插的行归自己。IS_PENDING / RELATIVE_PATH / MediaStore.Downloads 都是
 *    API 29+ 的东西，**29 正好是它的地板**，不用做版本判断。
 *
 * ⚠️ **必须自己开线程**。Capacitor 的插件方法跑在一条**共享的**单线程上
 *    （Bridge 里 HandlerThread("CapacitorPlugins") + taskHandler.post），所有插件
 *    方法排队共用。写文件是 IO，堵在那儿会把提醒、检查更新那些也一起卡住。
 *    NativeUpdaterPlugin 的 download() 是同一处理，理由一样。
 */
@CapacitorPlugin(name = "NativeFiles")
public class NativeFilesPlugin extends Plugin {

    private static final String TAG = "NativeFiles";

    /**
     * 文件名长度上限。MediaStore 自己没写死这个数，但 DISPLAY_NAME 是数据库里的一个
     * TEXT 列，塞个几百字符的长名字进去，某些文件管理器读出来会截断或乱码。
     * 我们生成的名字（`我的课表-20261009.xlsx`）远不到这个长度，留足余量。
     */
    private static final int MAX_NAME = 120;

    /** 写盘线程。单线程是有意的：同时只允许存一份，连点两下不会写两次 */
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    /**
     * 参数：`fileName` / `mime` / `base64`。
     * 成功回 `{ uri, name }` —— `name` 是**最终落盘的名字**，未必等于传进来的那个
     * （下载目录里有同名文件时系统会自动编号，见下面 readBackName）。
     */
    @PluginMethod
    public void saveToDownloads(final PluginCall call) {
        final String rawName = call.getString("fileName");
        final String mime = call.getString("mime", "application/octet-stream");
        final String base64 = call.getString("base64");

        if (rawName == null || base64 == null || base64.isEmpty()) {
            call.reject("导出参数不完整");
            return;
        }

        final String fileName = safeName(rawName);
        if (fileName == null) {
            call.reject("文件名不合法");
            return;
        }

        io.execute(() -> {
            try {
                save(fileName, mime, base64, call);
            } catch (Exception e) {
                Log.e(TAG, "保存失败", e);
                call.reject("保存失败：" + e.getMessage());
            }
        });
    }

    private void save(String fileName, String mime, String base64, PluginCall call) throws Exception {
        Context ctx = getContext();
        ContentResolver resolver = ctx.getContentResolver();

        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
        values.put(MediaStore.Downloads.MIME_TYPE, mime);
        // "Download"。落到这里就是文件管理器里那个「下载」文件夹，用户找得到
        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        // ⚠️ 先标成"正在写"。这一行下去文件就已经存在了，但别的 App 查询不到，
        //    写一半崩了也不会被当成一份完整文件读走。写完必须清 0
        values.put(MediaStore.Downloads.IS_PENDING, 1);

        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) {
            throw new IllegalStateException("系统没有给出保存位置，可能是存储空间不够");
        }

        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            OutputStream os = resolver.openOutputStream(uri);
            if (os == null) throw new IllegalStateException("打不开刚建好的文件");
            try {
                os.write(bytes);
                os.flush();
            } finally {
                os.close();
            }

            ContentValues done = new ContentValues();
            done.put(MediaStore.Downloads.IS_PENDING, 0);
            resolver.update(uri, done, null, null);
        } catch (Exception e) {
            // ⚠️ 失败要清场。删掉那一行会把半截文件一起收走；留着的话用户会在
            //    「下载」里看到一个打不开的 .xlsx，比什么都不留更让人困惑
            try {
                resolver.delete(uri, null, null);
            } catch (Exception ignore) {
                // 清不掉就算了，别让清场本身的异常盖住真正的原因
            }
            throw e;
        }

        JSObject ret = new JSObject();
        ret.put("uri", uri.toString());
        ret.put("name", readBackName(resolver, uri, fileName));
        call.resolve(ret);
    }

    /**
     * 问系统实际落盘叫什么名字。
     *
     * 下载目录里已经有同名文件时，MediaStore 会自己加编号（`xx (1).xlsx`），
     * 而我们传进去的 DISPLAY_NAME 只是个"想要的名字"。界面上要告诉用户文件叫什么，
     * 报错了名用户找不到文件 —— 所以写完读回来。
     *
     * 读不到就退回传进去的那个名字：这是一句给用户看的提示，不值得为它报错。
     */
    private static String readBackName(ContentResolver resolver, Uri uri, String fallback) {
        Cursor c = null;
        try {
            c = resolver.query(uri, new String[] { MediaStore.Downloads.DISPLAY_NAME },
                    null, null, null);
            if (c != null && c.moveToFirst()) {
                String name = c.getString(0);
                if (name != null && !name.isEmpty()) return name;
            }
        } catch (Exception e) {
            Log.w(TAG, "读回落盘文件名失败，用传入的名字", e);
        } finally {
            if (c != null) c.close();
        }
        return fallback;
    }

    /**
     * 只取文件名本身。传进来的名字是我们自己拼的（`我的课表-20261009.xlsx`），
     * 但**不信任它** —— 带上路径分隔符或 `..` 的话，MediaStore 的行为不好预期。
     * 不合规返回 `null`，调用方直接拒绝。
     */
    private static String safeName(String raw) {
        String name = new File(raw).getName();
        if (name.isEmpty() || name.equals("..") || name.startsWith(".")) return null;
        if (name.length() > MAX_NAME) return null;
        // getName() 在 Windows 风格的分隔符上不生效，这里自己再挡一道
        if (name.indexOf('/') >= 0 || name.indexOf('\\') >= 0) return null;
        return name;
    }
}
