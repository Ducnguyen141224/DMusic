package vn.dmusic.app

import android.accounts.Account
import android.accounts.AccountManager
import android.app.Activity
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.google.android.gms.common.AccountPicker
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope

class GoogleAuthorizationActivity : ComponentActivity() {
    private val scopes = listOf(Scope("https://www.googleapis.com/auth/youtube.readonly"))
    private val consent = registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
        if (result.resultCode != Activity.RESULT_OK || result.data == null) finishDenied()
        else runCatching { Identity.getAuthorizationClient(this).getAuthorizationResultFromIntent(result.data) }
            .onSuccess { complete(it) }.onFailure { finishDenied() }
    }
    private val picker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val name = result.data?.getStringExtra(AccountManager.KEY_ACCOUNT_NAME)
        if (result.resultCode == Activity.RESULT_OK && name != null) {
            getSharedPreferences("google_account", MODE_PRIVATE).edit().putString("name", name).apply()
            authorize()
        } else finishDenied()
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) return
        if (intent.getBooleanExtra("switchAccount", false) || getSharedPreferences("google_account", MODE_PRIVATE).getString("name", null) == null) {
            val options = AccountPicker.AccountChooserOptions.Builder().setAllowableAccountsTypes(listOf("com.google")).setAlwaysShowAccountPicker(true).build()
            picker.launch(AccountPicker.newChooseAccountIntent(options))
        } else authorize()
    }
    private fun authorize() {
        val request = AuthorizationRequest.builder().setRequestedScopes(scopes)
        getSharedPreferences("google_account", MODE_PRIVATE).getString("name", null)?.let { request.setAccount(Account(it, "com.google")) }
        Identity.getAuthorizationClient(this).authorize(request.build())
            .addOnSuccessListener { result ->
                if (result.hasResolution()) {
                    val pending = result.pendingIntent
                    if (pending == null) finishDenied() else consent.launch(IntentSenderRequest.Builder(pending.intentSender).build())
                } else complete(result)
            }.addOnFailureListener { finishDenied() }
    }
    private fun complete(result: AuthorizationResult) {
        val token = result.accessToken
        if (token.isNullOrBlank() || !result.grantedScopes.containsAll(scopes.map { it.scopeUri })) { finishDenied(); return }
        val email = getSharedPreferences("google_account", MODE_PRIVATE).getString("name", "") ?: ""
        setResult(Activity.RESULT_OK, Intent().putExtra("accessToken", token).putExtra("email", email))
        finish()
    }
    private fun finishDenied() { setResult(Activity.RESULT_CANCELED); finish() }
}
