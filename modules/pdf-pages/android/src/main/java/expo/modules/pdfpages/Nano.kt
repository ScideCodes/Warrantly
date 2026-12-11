package expo.modules.pdfpages

import android.os.Build
import android.util.Log
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateContentRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

// Gemini Nano through Android's AICore: the prompt and the answer stay on the phone.
object Nano {
  private val downloads = CoroutineScope(Dispatchers.IO)

  // The model's answer, or null when this phone has no model ready. A phone that can download it starts
  // doing so, and has it for a later receipt.
  suspend fun ask(prompt: String): String? {
    if (Build.VERSION.SDK_INT < 26) return null
    val model = Generation.getClient()
    val status = model.checkStatus()
    Log.i("WarrantlyNano", "status $status") // 0 unavailable, 1 downloadable, 2 downloading, 3 ready
    return when (status) {
      FeatureStatus.AVAILABLE -> model.generateContent(
        generateContentRequest(TextPart(prompt)) { temperature = 0f; topK = 1 }
      ).candidates.firstOrNull()?.text
      FeatureStatus.DOWNLOADABLE -> {
        downloads.launch { runCatching { model.download().collect {} } }
        null
      }
      else -> null
    }
  }
}
