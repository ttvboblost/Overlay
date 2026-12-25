package com.boblost.studio;

import android.os.CancellationSignal;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

@CapacitorPlugin(name = "StudioGoogleSignIn")
public class StudioGoogleSignInPlugin extends Plugin {
    @PluginMethod
    public void signIn(PluginCall call) {
        String clientId = call.getString("clientId");
        String nonce = call.getString("nonce");
        if (clientId == null || clientId.length() > 160 || !clientId.matches("[A-Za-z0-9._-]+\\.apps\\.googleusercontent\\.com")
                || nonce == null || !nonce.matches("[A-Za-z0-9_-]{43}")) {
            call.reject("invalid_google_request");
            return;
        }
        final android.app.Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) { call.reject("google_unavailable"); return; }
        activity.runOnUiThread(() -> {
            try {
                var option = new GetSignInWithGoogleOption.Builder(clientId).setNonce(nonce).build();
                var request = new GetCredentialRequest.Builder().addCredentialOption(option).build();
                CredentialManager.create(activity).getCredentialAsync(activity, request, new CancellationSignal(),
                    ContextCompat.getMainExecutor(activity), new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override public void onResult(GetCredentialResponse result) {
                        try {
                            if (!(result.getCredential() instanceof CustomCredential credential)
                                || !GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                                call.reject("google_unavailable"); return;
                            }
                            String token = GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken();
                            JSObject response = new JSObject();
                            response.put("idToken", token);
                            call.resolve(response);
                        } catch (RuntimeException ignored) { call.reject("google_unavailable"); }
                    }
                    @Override public void onError(GetCredentialException error) {
                        if (error instanceof GetCredentialCancellationException) call.reject("google_cancelled");
                        else if (error instanceof NoCredentialException) call.reject("google_no_account");
                        else call.reject("google_unavailable");
                    }
                });
            } catch (RuntimeException ignored) { call.reject("google_unavailable"); }
        });
    }
}
