package vn.dmusic.app

import android.graphics.Color
import android.os.Build
import android.os.Bundle
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  companion object {
    @Volatile var insetTopDp: Float = 0f
    @Volatile var insetBottomDp: Float = 0f
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT)
    )
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isNavigationBarContrastEnforced = false
      window.isStatusBarContrastEnforced = false
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      runCatching {
        val currentDisplay = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) display else @Suppress("DEPRECATION") windowManager.defaultDisplay
        currentDisplay?.let { disp ->
          val active = disp.mode
          val best = disp.supportedModes
            .filter { it.physicalWidth == active.physicalWidth && it.physicalHeight == active.physicalHeight }
            .maxByOrNull { it.refreshRate }
          if (best != null && best.modeId != active.modeId) {
            window.attributes = window.attributes.apply {
              preferredDisplayModeId = best.modeId
            }
          }
        }
      }
    }
    val density = resources.displayMetrics.density.coerceAtLeast(1f)
    ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { _, insets ->
      val topBars = insets.getInsets(
        WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.displayCutout()
      )
      val bottomBars = insets.getInsets(WindowInsetsCompat.Type.navigationBars())
      insetTopDp = (topBars.top / density).coerceAtLeast(0f)
      insetBottomDp = (bottomBars.bottom / density).coerceAtLeast(0f)
      insets
    }
    ViewCompat.requestApplyInsets(window.decorView)
  }
}
