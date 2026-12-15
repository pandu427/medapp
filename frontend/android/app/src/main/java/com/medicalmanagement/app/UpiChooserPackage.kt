package com.medicalmanagement.app

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

class UpiChooserPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(UpiChooserModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}

private class UpiChooserModule(
  reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {
  override fun getName() = "UpiChooser"

  @ReactMethod
  fun openChooser(uri: String, promise: Promise) {
    val paymentUri = Uri.parse(uri)
    if (paymentUri.scheme != "upi" || paymentUri.host != "pay") {
      promise.reject("E_INVALID_UPI_URI", "A valid UPI payment link is required")
      return
    }

    val activity = currentActivity
    if (activity == null) {
      promise.reject("E_NO_ACTIVITY", "The app is not active")
      return
    }

    val intent = Intent(Intent.ACTION_VIEW, paymentUri)
    val chooser = Intent.createChooser(intent, "Choose a UPI app")
    activity.runOnUiThread {
      try {
        activity.startActivity(chooser)
        promise.resolve(true)
      } catch (error: ActivityNotFoundException) {
        promise.reject("E_NO_UPI_APPS", "No compatible UPI apps are installed", error)
      } catch (error: Exception) {
        promise.reject("E_UPI_CHOOSER", error)
      }
    }
  }
}
