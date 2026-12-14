package org.bitlap.motion.mobile

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import android.view.View
import android.view.WindowManager
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import kotlin.concurrent.thread

@TauriPlugin
class MotionMobilePlugin(private val activity: Activity) : Plugin(activity) {
    private var web: WebView? = null
    private var saving: Invoke? = null

    override fun load(webView: WebView) = activity.runOnUiThread {
        web = webView
        val window = activity.window
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        val content = activity.findViewById<View>(android.R.id.content)
        var keyboardVisible = false
        // 系统手势区和输入法取并集。让 WebView 获得实际可用高度，不向网页重复分发边距。
        ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
            val edges = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            view.setPadding(edges.left, edges.top, edges.right, edges.bottom)
            val visible = insets.isVisible(WindowInsetsCompat.Type.ime())
            if (keyboardVisible != visible) {
                keyboardVisible = visible
                trigger("keyboard", JSObject().apply { put("visible", visible) })
            }
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(content)
    }

    @Command
    fun setTheme(invoke: Invoke) = activity.runOnUiThread {
        val dark = invoke.getArgs().getBoolean("dark")
        val color = Color.parseColor(if (dark) "#1c1f2e" else "#f3f5f8")
        activity.findViewById<View>(android.R.id.content).setBackgroundColor(color)
        val window = activity.window
        window.statusBarColor = color
        if (android.os.Build.VERSION.SDK_INT >= 26) window.navigationBarColor = color
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
        invoke.resolve()
    }

    override fun onPause(activity: AppCompatActivity) {
        trigger("lifecycle", JSObject().apply { put("state", "inactive") })
    }

    override fun onResume(activity: AppCompatActivity) {
        trigger("lifecycle", JSObject().apply { put("state", "active") })
    }

    override fun onDestroy(activity: AppCompatActivity) {
        saving?.reject("Activity closed")
        saving = null
        web = null
    }

    @Command
    fun finishSave(invoke: Invoke) = invoke.resolve()

    @Command
    fun openURL(invoke: Invoke) = activity.runOnUiThread {
        val url = Uri.parse(invoke.getArgs().getString("url"))
        if (url.scheme != "https" || url.host != "github.com" || url.pathSegments.firstOrNull() != "bitlap") {
            return@runOnUiThread invoke.reject("Invalid project link")
        }
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, url))
            invoke.resolve()
        } catch (error: Exception) {
            invoke.reject("Cannot open browser", error)
        }
    }

    // 文件仅来自 Rust 为本次导出创建的随机临时目录。用户通过系统选择器授予单个目标的写权限。
    private fun exportFile(invoke: Invoke): File {
        val file = File(invoke.getArgs().getString("path")).canonicalFile
        val folder = requireNotNull(file.parentFile)
        require(folder.parentFile == activity.cacheDir.canonicalFile &&
            folder.name.startsWith("motion-share-") && file.isFile)
        return file
    }

    @Command
    fun shareFile(invoke: Invoke) = activity.runOnUiThread {
        if (saving != null) return@runOnUiThread invoke.reject("Export already in progress")
        try {
            val file = exportFile(invoke)
            val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase())
                    ?: "application/octet-stream"
                putExtra(Intent.EXTRA_TITLE, file.name)
            }
            saving = invoke
            startActivityForResult(invoke, intent, "onExport")
        } catch (error: Exception) {
            saving = null
            invoke.reject("Cannot start export", error)
        }
    }

    @ActivityCallback
    fun onExport(invoke: Invoke, result: ActivityResult) {
        if (saving !== invoke) return
        saving = null
        if (result.resultCode != Activity.RESULT_OK) {
            invoke.resolve(JSObject().apply { put("shared", false) })
            return
        }
        val uri = result.data?.data ?: return invoke.reject("No export destination")
        thread(name = "motion-export") {
            try {
                val file = exportFile(invoke)
                require(uri.scheme == "content")
                requireNotNull(activity.contentResolver.openOutputStream(uri, "wt")).use { output ->
                    file.inputStream().use { it.copyTo(output) }
                }
                invoke.resolve(JSObject().apply { put("shared", true) })
            } catch (error: Exception) {
                invoke.reject("Cannot write document", error)
            }
        }
    }

    @Command
    fun printDocument(invoke: Invoke) = activity.runOnUiThread {
        val view = web ?: return@runOnUiThread invoke.reject("Document unavailable")
        try {
            val printer = activity.getSystemService(Activity.PRINT_SERVICE) as PrintManager
            val adapter = view.createPrintDocumentAdapter("Motion")
            // 等打印服务结束后再让 React 移除页面，避免生成空白 PDF。
            printer.print("Motion", object : PrintDocumentAdapter() {
                override fun onStart() = adapter.onStart()
                override fun onLayout(old: PrintAttributes?, new: PrintAttributes, signal: CancellationSignal,
                    callback: LayoutResultCallback, extras: Bundle?) = adapter.onLayout(old, new, signal, callback, extras)
                override fun onWrite(pages: Array<out PageRange>, target: ParcelFileDescriptor,
                    signal: CancellationSignal, callback: WriteResultCallback) = adapter.onWrite(pages, target, signal, callback)
                override fun onFinish() {
                    adapter.onFinish()
                    invoke.resolve()
                }
            }, null) ?: invoke.reject("Print service unavailable")
        } catch (error: Exception) {
            invoke.reject("Cannot print document", error)
        }
    }
}
