const { withMainApplication, withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const MODULE_KT = `package {{PACKAGE}}

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableNativeMap
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

class PdfPageRendererModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private class DocumentSession(
    val parcelFileDescriptor: ParcelFileDescriptor,
    val pdfRenderer: PdfRenderer,
    var reusableBitmap: Bitmap? = null,
    var reusableRowBuffer: IntArray? = null
  ) {
    fun close() {
      try { reusableBitmap?.recycle() } catch (_: Exception) {}
      reusableBitmap = null
      reusableRowBuffer = null
      try { pdfRenderer.close() } catch (_: Exception) {}
      try { parcelFileDescriptor.close() } catch (_: Exception) {}
    }
  }

  private val executor = Executors.newSingleThreadExecutor()
  private val sessions = HashMap<String, DocumentSession>()

  override fun getName(): String = NAME

  override fun invalidate() {
    executor.execute {
      val activeSessions = sessions.values.toList()
      sessions.clear()
      for (session in activeSessions) {
        session.close()
      }
    }
    executor.shutdown()
    super.invalidate()
  }

  @ReactMethod
  fun openDocument(filePath: String, promise: Promise) {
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
        val docId = UUID.randomUUID().toString()
        val pageCount = pdfRenderer.pageCount
        sessions[docId] = DocumentSession(parcelFileDescriptor, pdfRenderer)

        val result = WritableNativeMap().apply {
          putString("docId", docId)
          putInt("pageCount", pageCount)
        }
        promise.resolve(result)
      } catch (ex: Exception) {
        try { pdfRenderer?.close() } catch (_: Exception) {}
        try { parcelFileDescriptor?.close() } catch (_: Exception) {}
        promise.reject("OPEN_DOCUMENT_ERROR", ex.message ?: "Failed to open PDF document", ex)
      }
    }
  }

  @ReactMethod
  fun renderDocumentPage(
    docId: String,
    page: Int,
    dpi: Int,
    format: String,
    quality: Int,
    invert: Boolean,
    outputPath: String?,
    promise: Promise
  ) {
    executor.execute {
      val session = sessions[docId]
      if (session == null) {
        promise.reject("INVALID_SESSION", "Document session $docId not found or already closed")
        return@execute
      }

      try {
        val result = renderFromRenderer(
          pdfRenderer = session.pdfRenderer,
          page = page,
          dpi = dpi,
          format = format,
          quality = quality,
          invert = invert,
          outputPath = outputPath,
          session = session
        )
        promise.resolve(result)
      } catch (invalidPage: InvalidPageException) {
        promise.reject("INVALID_PAGE", invalidPage.message ?: "Invalid page number")
      } catch (oom: OutOfMemoryError) {
        promise.reject("OOM_ERROR", "Out of memory while rendering page $page at \${dpi} DPI", oom)
      } catch (ex: Exception) {
        promise.reject("RENDER_ERROR", ex.message ?: "Failed to render PDF page", ex)
      }
    }
  }

  @ReactMethod
  fun closeDocument(docId: String, promise: Promise) {
    executor.execute {
      try {
        val session = sessions.remove(docId)
        session?.close()
        promise.resolve(session != null)
      } catch (ex: Exception) {
        promise.reject("CLOSE_DOCUMENT_ERROR", ex.message ?: "Failed to close PDF document", ex)
      }
    }
  }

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
      try {
        parcelFileDescriptor = openFileDescriptor(filePath)
        if (parcelFileDescriptor == null) {
          promise.reject("FILE_NOT_FOUND", "File $filePath not found")
          return@execute
        }

        pdfRenderer = PdfRenderer(parcelFileDescriptor)
        val result = renderFromRenderer(
          pdfRenderer = pdfRenderer,
          page = page,
          dpi = dpi,
          format = format,
          quality = quality,
          invert = invert,
          outputPath = null,
          session = null
        )
        promise.resolve(result)
      } catch (invalidPage: InvalidPageException) {
        promise.reject("INVALID_PAGE", invalidPage.message ?: "Invalid page number")
      } catch (oom: OutOfMemoryError) {
        promise.reject("OOM_ERROR", "Out of memory while rendering page $page at \${dpi} DPI", oom)
      } catch (ex: Exception) {
        promise.reject("RENDER_ERROR", ex.message ?: "Failed to render PDF page", ex)
      } finally {
        try { pdfRenderer?.close() } catch (_: Exception) {}
        try { parcelFileDescriptor?.close() } catch (_: Exception) {}
      }
    }
  }

  private fun renderFromRenderer(
    pdfRenderer: PdfRenderer,
    page: Int,
    dpi: Int,
    format: String,
    quality: Int,
    invert: Boolean,
    outputPath: String?,
    session: DocumentSession?
  ): WritableNativeMap {
    if (page < 0 || page >= pdfRenderer.pageCount) {
      throw InvalidPageException(
        "Page number $page is invalid, file has \${pdfRenderer.pageCount} pages"
      )
    }

    var currentPage: PdfRenderer.Page? = null
    var ownedBitmap: Bitmap? = null
    try {
      currentPage = pdfRenderer.openPage(page)
      val pageWidthPt = currentPage.width
      val pageHeightPt = currentPage.height
      val clampedDpi = dpi.coerceIn(72, 600)
      val scale = clampedDpi / 72.0

      var targetWidth = max(1, (pageWidthPt * scale).roundToInt())
      var targetHeight = max(1, (pageHeightPt * scale).roundToInt())

      val longestSide = max(targetWidth, targetHeight)
      if (longestSide > MAX_DIMENSION_PX) {
        val ratio = MAX_DIMENSION_PX.toDouble() / longestSide.toDouble()
        targetWidth = max(1, (targetWidth * ratio).roundToInt())
        targetHeight = max(1, (targetHeight * ratio).roundToInt())
      }

      val bitmap: Bitmap = if (session != null) {
        var cached = session.reusableBitmap
        if (cached == null || cached.isRecycled || cached.width != targetWidth || cached.height != targetHeight) {
          try { cached?.recycle() } catch (_: Exception) {}
          cached = Bitmap.createBitmap(targetWidth, targetHeight, Bitmap.Config.ARGB_8888)
          session.reusableBitmap = cached
        }
        cached
      } else {
        Bitmap.createBitmap(targetWidth, targetHeight, Bitmap.Config.ARGB_8888).also {
          ownedBitmap = it
        }
      }

      bitmap.eraseColor(Color.WHITE)

      // When destClip and transform are null, PdfRenderer scales the page to fill the bitmap cleanly.
      currentPage.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
      currentPage.close()
      currentPage = null

      if (invert) {
        val updatedBuffer = invertBitmapInPlace(bitmap, session?.reusableRowBuffer)
        if (session != null) {
          session.reusableRowBuffer = updatedBuffer
        }
      }

      val normalizedFormat = format.lowercase()
      val clampedQuality = quality.coerceIn(10, 100)
      val ext = when (normalizedFormat) {
        "png" -> "png"
        "webp" -> "webp"
        else -> "jpg"
      }

      val outputFile = resolveOutputFile(outputPath, page, ext)

      BufferedOutputStream(FileOutputStream(outputFile), OUTPUT_BUFFER_SIZE_BYTES).use { out ->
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
        val effectiveQuality = when {
          normalizedFormat == "png" -> 100
          normalizedFormat == "webp" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && clampedQuality >= 100 -> 75
          else -> clampedQuality
        }
        val ok = bitmap.compress(compressFormat, effectiveQuality, out)
        if (!ok) {
          throw RuntimeException("Failed to compress bitmap as $normalizedFormat")
        }
        out.flush()
      }

      return WritableNativeMap().apply {
        putString("uri", Uri.fromFile(outputFile).toString())
        putInt("width", targetWidth)
        putInt("height", targetHeight)
        putInt("pageWidth", pageWidthPt)
        putInt("pageHeight", pageHeightPt)
      }
    } finally {
      try { ownedBitmap?.recycle() } catch (_: Exception) {}
      try { currentPage?.close() } catch (_: Exception) {}
    }
  }

  private fun invertBitmapInPlace(bitmap: Bitmap, existingBuffer: IntArray?): IntArray {
    val width = bitmap.width
    val height = bitmap.height
    val chunkRows = min(INVERT_CHUNK_ROWS, height)
    val requiredSize = width * chunkRows
    val buffer = if (existingBuffer != null && existingBuffer.size >= requiredSize) {
      existingBuffer
    } else {
      IntArray(requiredSize)
    }

    var y = 0
    while (y < height) {
      val rows = min(chunkRows, height - y)
      val count = width * rows
      bitmap.getPixels(buffer, 0, width, 0, y, width, rows)
      for (idx in 0 until count) {
        buffer[idx] = buffer[idx] xor 0x00FFFFFF
      }
      bitmap.setPixels(buffer, 0, width, 0, y, width, rows)
      y += rows
    }
    return buffer
  }

  private fun resolveOutputFile(outputPath: String?, page: Int, ext: String): File {
    if (!outputPath.isNullOrBlank()) {
      val resolvedPath = if (outputPath.startsWith("file://")) {
        Uri.decode(outputPath.removePrefix("file://"))
      } else {
        outputPath
      }
      val targetFile = File(resolvedPath)
      targetFile.parentFile?.let { parent ->
        if (!parent.exists()) {
          parent.mkdirs()
        }
      }
      return targetFile
    }
    return File(
      reactApplicationContext.cacheDir,
      "pdf_render_p\${page}_\${UUID.randomUUID()}.$ext"
    )
  }

  private fun openFileDescriptor(filePath: String): ParcelFileDescriptor? {
    if (filePath.startsWith("file://")) {
      val localFile = File(Uri.decode(filePath.removePrefix("file://")))
      if (localFile.exists()) {
        return ParcelFileDescriptor.open(localFile, ParcelFileDescriptor.MODE_READ_ONLY)
      }
    }
    if (filePath.startsWith("/")) {
      return ParcelFileDescriptor.open(File(filePath), ParcelFileDescriptor.MODE_READ_ONLY)
    }
    val uri = Uri.parse(filePath)
    return when (uri.scheme) {
      ContentResolver.SCHEME_CONTENT, ContentResolver.SCHEME_FILE -> {
        reactApplicationContext.contentResolver.openFileDescriptor(uri, "r")
      }
      else -> null
    }
  }

  private class InvalidPageException(message: String) : Exception(message)

  companion object {
    const val NAME = "PdfPageRenderer"
    private const val MAX_DIMENSION_PX = 4096
    private const val INVERT_CHUNK_ROWS = 64
    private const val OUTPUT_BUFFER_SIZE_BYTES = 65536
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
