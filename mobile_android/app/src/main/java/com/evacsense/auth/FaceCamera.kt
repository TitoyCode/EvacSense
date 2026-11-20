package com.evacsense.auth

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.util.Base64
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import java.io.ByteArrayOutputStream
import java.io.File

internal class FaceCamera(
    private val activity: ComponentActivity,
    purpose: String,
    private val onPhoto: (String) -> Unit,
    private val onError: (String) -> Unit
) {
    private val file get() = File(activity.cacheDir, "check-in-photos/$purposeName.jpg")
    private val purposeName = purpose
    private val capture = activity.registerForActivityResult(object : ActivityResultContracts.TakePicture() {
        override fun createIntent(context: Context, input: Uri): Intent = super.createIntent(context, input)
            .putExtra("android.intent.extra.USE_FRONT_CAMERA", true)
            .putExtra("android.intent.extras.CAMERA_FACING", 1)
    }) { taken ->
        val photo = runCatching { if (taken) encodePhoto() else null }.getOrNull()
        file.delete()
        if (photo != null) onPhoto(photo)
        else onError(if (taken) "The photo could not be read. Retake it." else "No photo was captured.")
    }
    private val permission = activity.registerForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        if (allowed) open() else onError("Allow camera access to take a check-in photo.")
    }

    fun launch() {
        if (ContextCompat.checkSelfPermission(activity, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) open()
        else permission.launch(Manifest.permission.CAMERA)
    }

    private fun open() {
        runCatching {
            file.parentFile?.mkdirs()
            file.delete()
            capture.launch(FileProvider.getUriForFile(activity, "${activity.packageName}.photos", file))
        }.onFailure { onError("No camera is available.") }
    }

    private fun encodePhoto(): String? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 1400) sample *= 2
        val bitmap = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
        val orientation = ExifInterface(file.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
        val transform = Matrix().apply {
            when (orientation) {
                ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> setScale(-1f, 1f)
                ExifInterface.ORIENTATION_FLIP_VERTICAL -> setScale(1f, -1f)
                ExifInterface.ORIENTATION_ROTATE_90 -> setRotate(90f)
                ExifInterface.ORIENTATION_ROTATE_180 -> setRotate(180f)
                ExifInterface.ORIENTATION_ROTATE_270 -> setRotate(270f)
                ExifInterface.ORIENTATION_TRANSPOSE -> { setRotate(90f); postScale(-1f, 1f) }
                ExifInterface.ORIENTATION_TRANSVERSE -> { setRotate(270f); postScale(-1f, 1f) }
            }
        }
        val portrait = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, transform, true)
        val bytes = ByteArrayOutputStream()
        for (quality in listOf(88, 72, 55)) {
            bytes.reset()
            if (portrait.compress(Bitmap.CompressFormat.JPEG, quality, bytes) && bytes.size() <= 600_000) {
                return Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
            }
        }
        return null
    }
}
