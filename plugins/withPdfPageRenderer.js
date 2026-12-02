const { withMainApplication, withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const MODULE_KT = `package {{PACKAGE}}

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableNativeMap
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.roundToInt

class PdfPageRendererModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private val executor = Executors.newSingleThreadExecutor()

  override fun getName(): String = NAME

  @ReactMethod
  fun getPageCount(filePath: String, promise: Promise) {
    executor.execute {
      var parcelFileDescriptor: ParcelFileDescriptor? = null
      var pdfRenderer: PdfRenderer? = null
      try {
        parcelFileDescriptor = openFileDescriptor(filePath)
        if (parcelFileDescriptor == null) {
          promise.reject("FILE_NOT_FOUND", "File $filePath not found")
          return@execute
        }

        pdfRenderer = PdfRenderer(parcelFileDescriptor)
        promise.resolve(pdfRenderer.pageCount)
      } catch (ex: Exception) {
        promise.reject("PAGE_COUNT_ERROR", ex.message ?: "Failed to get PDF page count", ex)
      } finally {
        try { pdfRenderer?.close() } catch (_: Exception) {}
        try { parcelFileDescriptor?.close() } catch (_: Exception) {}
      }
    }
  }

  @ReactMethod
  fun renderPage(
    filePath: String,
    page: Int,
    dpi: Int,
    format: String,
    quality: Int,
    invert: Boolean,
    promise: Promise
  ) {
    executor.execute {
      var parcelFileDescriptor: ParcelFileDescriptor? = null
      var pdfRenderer: PdfRenderer? = null
      var currentPage: PdfRenderer.Page? = null
      var bitmap: Bitmap? = null
      try {
        parcelFileDescriptor = openFileDescriptor(filePath)
        if (parcelFileDescriptor == null) {
          promise.reject("FILE_NOT_FOUND", "File $filePath not found")
          return@execute
        }

        pdfRenderer = PdfRenderer(parcelFileDescriptor)
        if (page < 0 || page >= pdfRenderer.pageCount) {
          promise.reject(
            "INVALID_PAGE",
            "Page number $page is invalid, file has \${pdfRenderer.pageCount} pages"
          )
          return@execute
        }

        currentPage = pdfRenderer.openPage(page)
        val clampedDpi = dpi.coerceIn(72, 600)
        val scale = clampedDpi / 72.0

        var targetWidth = max(1, (currentPage.width * scale).roundToInt())
        var targetHeight = max(1, (currentPage.height * scale).roundToInt())

        val longestSide = max(targetWidth, targetHeight)
        if (longestSide > MAX_DIMENSION_PX) {
          val ratio = MAX_DIMENSION_PX.toDouble() / longestSide.toDouble()
          targetWidth = max(1, (targetWidth * ratio).roundToInt())
          targetHeight = max(1, (targetHeight * ratio).roundToInt())
        }

        bitmap = Bitmap.createBitmap(targetWidth, targetHeight, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.WHITE)

        currentPage.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
        currentPage.close()
        currentPage = null

        if (invert) {
          val invertedBitmap = Bitmap.createBitmap(targetWidth, targetHeight, Bitmap.Config.ARGB_8888)
          val canvas = Canvas(invertedBitmap)
          val invertMatrix = ColorMatrix(
            floatArrayOf(
              -1f, 0f, 0f, 0f, 255f,
              0f, -1f, 0f, 0f, 255f,
              0f, 0f, -1f, 0f, 255f,
              0f, 0f, 0f, 1f, 0f
            )
          )
          val paint = Paint().apply {
            colorFilter = ColorMatrixColorFilter(invertMatrix)
          }
          canvas.drawBitmap(bitmap, 0f, 0f, paint)
          bitmap.recycle()
          bitmap = invertedBitmap
        }

        val normalizedFormat = format.lowercase()
        val clampedQuality = quality.coerceIn(10, 100)
        val ext = when (normalizedFormat) {
          "png" -> "png"
          "webp" -> "webp"
          else -> "jpg"
        }

        val outputFile = File(
          reactApplicationContext.cacheDir,
          "pdf_render_p\${page}_\${UUID.randomUUID()}.$ext"
        )

        FileOutputStream(outputFile).use { out ->
          val compressFormat = when (normalizedFormat) {
            "png" -> Bitmap.CompressFormat.PNG
            "webp" -> {
              if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                if (clampedQuality >= 100) {
                  Bitmap.CompressFormat.WEBP_LOSSLESS
                } else {
                  Bitmap.CompressFormat.WEBP_LOSSY
                }
              } else {
                @Suppress("DEPRECATION")
                Bitmap.CompressFormat.WEBP
              }
            }
            else -> Bitmap.CompressFormat.JPEG
          }
          val ok = bitmap.compress(
            compressFormat,
            if (normalizedFormat == "png") 100 else clampedQuality,
            out
          )
          if (!ok) {
            throw RuntimeException("Failed to compress bitmap as $normalizedFormat")
          }
          out.flush()
        }

        val result = WritableNativeMap().apply {
          putString("uri", Uri.fromFile(outputFile).toString())
          putInt("width", targetWidth)
          putInt("height", targetHeight)
        }
        promise.resolve(result)
      } catch (oom: OutOfMemoryError) {
        promise.reject("OOM_ERROR", "Out of memory while rendering page $page at \${dpi} DPI", oom)
      } catch (ex: Exception) {
        promise.reject("RENDER_ERROR", ex.message ?: "Failed to render PDF page", ex)
      } finally {
        try { bitmap?.recycle() } catch (_: Exception) {}
        try { currentPage?.close() } catch (_: Exception) {}
        try { pdfRenderer?.close() } catch (_: Exception) {}
        try { parcelFileDescriptor?.close() } catch (_: Exception) {}
      }
    }
  }

  private fun openFileDescriptor(filePath: String): ParcelFileDescriptor? {
    val uri = Uri.parse(filePath)
    return when {
      ContentResolver.SCHEME_CONTENT == uri.scheme || ContentResolver.SCHEME_FILE == uri.scheme -> {
        reactApplicationContext.contentResolver.openFileDescriptor(uri, "r")
      }
      filePath.startsWith("/") -> {
        ParcelFileDescriptor.open(File(filePath), ParcelFileDescriptor.MODE_READ_ONLY)
      }
      else -> null
    }
  }

  companion object {
    const val NAME = "PdfPageRenderer"
    private const val MAX_DIMENSION_PX = 4096
  }
}
`;

const PACKAGE_KT = `package {{PACKAGE}}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class PdfPageRendererPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> {
    return listOf(PdfPageRendererModule(reactContext))
  }

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> {
    return emptyList()
  }
}
`;

const withPdfPageRenderer = (config) => {
  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const pkg = modConfig.android?.package || 'com.anonymous.pdfdarkmode';
      const pkgPath = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app/src/main/java',
        ...pkg.split('.')
      );
      fs.mkdirSync(pkgPath, { recursive: true });
      fs.writeFileSync(
        path.join(pkgPath, 'PdfPageRendererModule.kt'),
        MODULE_KT.replace('{{PACKAGE}}', pkg)
      );
      fs.writeFileSync(
        path.join(pkgPath, 'PdfPageRendererPackage.kt'),
        PACKAGE_KT.replace('{{PACKAGE}}', pkg)
      );
      return modConfig;
    },
  ]);

  config = withMainApplication(config, (modConfig) => {
    const contents = modConfig.modResults.contents;
    if (!contents.includes('PdfPageRendererPackage()')) {
      modConfig.modResults.contents = contents.replace(
        'PackageList(this).packages.apply {',
        'PackageList(this).packages.apply {\n              add(PdfPageRendererPackage())'
      );
    }
    return modConfig;
  });

  return config;
};

module.exports = withPdfPageRenderer;
