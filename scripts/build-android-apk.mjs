import fs from 'fs';
import path from 'path';
import os from 'os';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import JSZip from 'jszip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const PUBLIC_DOWNLOADS = path.join(ROOT_DIR, 'public', 'downloads');
const DIST_DOWNLOADS = path.join(ROOT_DIR, 'dist', 'downloads');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const META_PATH = path.join(ROOT_DIR, 'version-meta.json');
const ICON_PATH = path.join(ROOT_DIR, 'public', 'pwa-512x512.png');

const CHECK_ONLY = process.argv.includes('--check-only');
const FORCE_REBUILD = process.argv.includes('--force');

function readAppVersion() {
  try {
    if (fs.existsSync(META_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(META_PATH, 'utf8'));
      if (typeof parsed.version === 'string' && /^\d+\.\d+\.\d+/.test(parsed.version.trim())) {
        return parsed.version.trim();
      }
    }
  } catch {
    // fallback below
  }
  return '2.51.0';
}

function computeAndroidVersionCode(semver) {
  const [maj = 2, min = 44, pat = 4] = semver
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  return Math.max(1, maj * 10000 + min * 100 + pat);
}

async function isValidApkFile(filePath, expectedVersion = null) {
  try {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 150_000) return false;
    const buf = fs.readFileSync(filePath);
    const zip = await JSZip.loadAsync(buf);
    const fileKeys = Object.keys(zip.files);
    const hasManifest = Boolean(zip.files['AndroidManifest.xml']);
    const dexKeys = fileKeys.filter((k) => k.endsWith('.dex'));
    const hasDex = dexKeys.length > 0;
    const hasSig = fileKeys.some(
      (k) => k.startsWith('META-INF/') && (k.endsWith('.RSA') || k.endsWith('.DSA') || k.endsWith('.EC'))
    );
    const hasEmbeddedWebIndex = Boolean(zip.files['assets/public/index.html']);
    const hasEmbeddedWebJs = fileKeys.some(
      (k) => k.startsWith('assets/public/assets/') && k.endsWith('.js')
    );
    const hasSwNotify = Boolean(zip.files['assets/public/sw-notify.js']);
    if (!hasManifest || !hasDex || !hasSig || !hasEmbeddedWebIndex || !hasEmbeddedWebJs || !hasSwNotify) {
      return false;
    }

    // Verify native call-reminder notification bridge exists in compiled bytecode
    let hasNativeNotifyBridge = false;
    for (const dk of dexKeys) {
      const dexBuf = await zip.files[dk].async('nodebuffer');
      if (dexBuf.includes(Buffer.from('AMHNativeNotify', 'ascii'))) {
        hasNativeNotifyBridge = true;
        break;
      }
    }
    if (!hasNativeNotifyBridge) return false;

    // Verify monochrome notification status bar icon resource is present
    let hasStatIcon = fileKeys.some((k) => k.endsWith('ic_stat_amh.xml'));
    if (!hasStatIcon && zip.files['resources.arsc']) {
      const arscBuf = await zip.files['resources.arsc'].async('nodebuffer');
      hasStatIcon = arscBuf.includes(Buffer.from('ic_stat_amh', 'ascii'));
    }
    if (!hasStatIcon) return false;

    if (expectedVersion) {
      const manifestBuf = await zip.files['AndroidManifest.xml'].async('nodebuffer');
      const manifestUtf16 = manifestBuf.toString('utf16le');
      const manifestUtf8 = manifestBuf.toString('utf8');
      if (!manifestUtf16.includes(expectedVersion) && !manifestUtf8.includes(expectedVersion)) {
        return false;
      }
    }

    return true;
  } catch {
    return false;
  }
}

function copyDirClean(srcDir, destDir, options = {}) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === 'downloads') continue;
    if (entry.name === 'aistudio' && path.basename(srcDir) === 'assets') continue;
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirClean(srcPath, dstPath, options);
    } else if (options.injectDebtCollectorBoot && entry.name === 'index.html') {
      let html = fs.readFileSync(srcPath, 'utf8');
      if (!html.includes('__AMH_APP_MODE__')) {
        const bootTag =
          '<script>window.__AMH_APP_MODE__="debt-collector";window.__AMH_APP_LOCKED__=true;</script>';
        html = html.includes('</head>')
          ? html.replace('</head>', `  ${bootTag}\n</head>`)
          : `${bootTag}\n${html}`;
      }
      fs.writeFileSync(dstPath, html, 'utf8');
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function buildMainActivityJava(packageName, isDebtCollector) {
  const reqCode = isDebtCollector ? 4574 : 4573;
  const authReturnUrl = isDebtCollector
    ? 'https://localhost/?app=debt-collector&autosync=1#'
    : 'https://localhost/?platform=apk&autosync=1#';

  return `package ${packageName};

import android.Manifest;
import android.app.AlarmManager;
import android.app.DownloadManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.MediaScannerConnection;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.ContactsContract;
import android.provider.MediaStore;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.telephony.SmsManager;
import android.telephony.SubscriptionInfo;
import android.telephony.SubscriptionManager;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import org.json.JSONArray;
import org.json.JSONObject;
import android.widget.Toast;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

public class MainActivity extends BridgeActivity {
    private static final int AMH_PERMISSION_REQ_CODE = ${reqCode};
    private ValueCallback<Uri[]> mFilePathCallback;
    private ActivityResultLauncher<Intent> mFileChooserLauncher;
    private ActivityResultLauncher<Intent> mVoiceLauncher;
    private SpeechRecognizer mSpeechRecognizer;

    public class NativeSmsBridge {
        @JavascriptInterface
        public boolean openExternalAuthUrl(String url) {
            if (url == null || !url.startsWith("https://")) return false;
            try {
                Intent chromeIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                chromeIntent.setPackage("com.android.chrome");
                chromeIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(chromeIntent);
                return true;
            } catch (Exception ignored) {
                // Fall back to default system browser
            }
            try {
                Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(browserIntent);
                return true;
            } catch (Exception ex) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean openWhatsAppDirect(String phone, String message, String preferredPackage) {
            String digits = phone != null ? phone.replaceAll("[^0-9]", "") : "";
            StringBuilder uriBuilder = new StringBuilder("whatsapp://send");
            boolean hasParam = false;
            if (!digits.isEmpty()) {
                uriBuilder.append("?phone=").append(digits);
                hasParam = true;
            }
            if (message != null && !message.isEmpty()) {
                uriBuilder.append(hasParam ? "&" : "?").append("text=").append(Uri.encode(message));
            }
            Uri waUri = Uri.parse(uriBuilder.toString());
            String primaryPkg = (preferredPackage != null && !preferredPackage.trim().isEmpty())
                ? preferredPackage.trim()
                : "com.whatsapp";
            String secondaryPkg = "com.whatsapp.w4b".equals(primaryPkg) ? "com.whatsapp" : "com.whatsapp.w4b";
            String[] pkgs = new String[]{ primaryPkg, secondaryPkg };
            for (String pkg : pkgs) {
                try {
                    Intent directIntent = new Intent(Intent.ACTION_VIEW, waUri);
                    directIntent.setPackage(pkg);
                    directIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
                    startActivity(directIntent);
                    return true;
                } catch (ActivityNotFoundException ignored) {
                    // Try secondary WhatsApp package
                } catch (Exception ignored) {
                    // Try fallback
                }
            }
            try {
                Intent genericIntent = new Intent(Intent.ACTION_VIEW, waUri);
                genericIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(genericIntent);
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean callPhoneDirect(String phone) {
            if (phone == null) return false;
            String trimmed = phone.trim();
            if (trimmed.isEmpty()) return false;
            String digits = trimmed.replaceAll("[^0-9]", "");
            if (digits.isEmpty()) return false;
            String dialTarget = trimmed.startsWith("+") ? ("+" + digits) : digits;
            Uri telUri = Uri.parse("tel:" + Uri.encode(dialTarget));
            boolean hasCallPerm = ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CALL_PHONE)
                == PackageManager.PERMISSION_GRANTED;
            if (hasCallPerm) {
                try {
                    Intent callIntent = new Intent(Intent.ACTION_CALL, telUri);
                    callIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(callIntent);
                    return true;
                } catch (Exception ignored) {
                    // Fall back to dialer if direct call is blocked by OS policy
                }
            }
            try {
                Intent dialIntent = new Intent(Intent.ACTION_DIAL, telUri);
                dialIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(dialIntent);
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean openSmsDirect(String phone, String message) {
            String digits = phone != null ? phone.replaceAll("[^0-9]", "") : "";
            String raw = phone != null ? phone.trim() : "";
            String dialTarget = (!digits.isEmpty() && raw.startsWith("+")) ? ("+" + digits) : digits;
            try {
                Intent smsIntent = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + Uri.encode(dialTarget)));
                if (message != null && !message.isEmpty()) {
                    smsIntent.putExtra("sms_body", message);
                }
                smsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(smsIntent);
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean isReady() {
            return ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public boolean requestSmsPermission() {
            final List<String> perms = new ArrayList<>();
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
                perms.add(Manifest.permission.SEND_SMS);
            }
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
                perms.add(Manifest.permission.READ_PHONE_STATE);
            }
            if (!perms.isEmpty()) {
                runOnUiThread(() -> ActivityCompat.requestPermissions(MainActivity.this, perms.toArray(new String[0]), AMH_PERMISSION_REQ_CODE));
                return false;
            }
            return true;
        }

        @JavascriptInterface
        public String getActiveSimsJson() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP_MR1) return "[]";
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
                return "[]";
            }
            try {
                SubscriptionManager sm = (SubscriptionManager) getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE);
                if (sm == null) return "[]";
                List<SubscriptionInfo> list = sm.getActiveSubscriptionInfoList();
                if (list == null || list.isEmpty()) return "[]";
                StringBuilder sb = new StringBuilder("[");
                for (int i = 0; i < list.size(); i++) {
                    SubscriptionInfo info = list.get(i);
                    if (i > 0) sb.append(",");
                    String name = info.getDisplayName() != null ? info.getDisplayName().toString().replace("\\"", "'") : ("SIM " + (info.getSimSlotIndex() + 1));
                    sb.append("{\\"slot\\":").append(info.getSimSlotIndex())
                      .append(",\\"subId\\":").append(info.getSubscriptionId())
                      .append(",\\"name\\":\\"").append(name).append("\\"}");
                }
                sb.append("]");
                return sb.toString();
            } catch (Exception ignored) {
                return "[]";
            }
        }

        @JavascriptInterface
        public boolean sendSms(String phone, String message) {
            return sendSmsWithSim(phone, message, -1);
        }

        @JavascriptInterface
        public boolean sendSmsWithSim(String phone, String message, int simSlot) {
            if (phone == null || phone.trim().isEmpty() || message == null || message.trim().isEmpty()) {
                return false;
            }
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
                requestSmsPermission();
                return false;
            }
            try {
                SmsManager smsManager = resolveSmsManager(simSlot);
                if (smsManager == null) return false;
                String dest = phone.trim();
                ArrayList<String> parts = smsManager.divideMessage(message);
                if (parts != null && parts.size() > 1) {
                    smsManager.sendMultipartTextMessage(dest, null, parts, null, null);
                } else {
                    smsManager.sendTextMessage(dest, null, message, null, null);
                }
                return true;
            } catch (Exception ex) {
                return false;
            }
        }

        private SmsManager resolveSmsManager(int simSlot) {
            SmsManager defaultMgr = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    ? getSystemService(SmsManager.class)
                    : SmsManager.getDefault();
            if (simSlot < 0 || Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP_MR1) {
                return defaultMgr;
            }
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
                return defaultMgr;
            }
            try {
                SubscriptionManager sm = (SubscriptionManager) getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE);
                if (sm == null) return defaultMgr;
                List<SubscriptionInfo> list = sm.getActiveSubscriptionInfoList();
                if (list == null || list.isEmpty()) return defaultMgr;
                SubscriptionInfo matched = null;
                for (SubscriptionInfo info : list) {
                    if (info.getSimSlotIndex() == simSlot) {
                        matched = info;
                        break;
                    }
                }
                if (matched == null && simSlot < list.size()) {
                    matched = list.get(simSlot);
                }
                if (matched != null) {
                    int subId = matched.getSubscriptionId();
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && defaultMgr != null) {
                        return defaultMgr.createForSubscriptionId(subId);
                    }
                    return SmsManager.getSmsManagerForSubscriptionId(subId);
                }
            } catch (Exception ignored) {
                // fallback to default SIM
            }
            return defaultMgr;
        }
    }

    public class NativeContactsBridge {
        @JavascriptInterface
        public boolean hasPermission() {
            return ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.READ_CONTACTS)
                == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public boolean requestPermission() {
            if (hasPermission()) {
                return true;
            }
            runOnUiThread(() -> {
                try {
                    ActivityCompat.requestPermissions(
                        MainActivity.this,
                        new String[]{Manifest.permission.READ_CONTACTS},
                        AMH_PERMISSION_REQ_CODE
                    );
                } catch (Exception ignored) {
                    // ignore permission request failure
                }
            });
            return false;
        }

        @JavascriptInterface
        public String getAllContactsJson() {
            return queryContactsInternal("", 2000);
        }

        @JavascriptInterface
        public String searchContacts(String query) {
            return queryContactsInternal(query != null ? query.trim() : "", 40);
        }

        private String queryContactsInternal(String filterQuery, int maxItems) {
            JSONArray out = new JSONArray();
            if (!hasPermission()) {
                return out.toString();
            }
            String qLower = filterQuery != null ? filterQuery.trim().toLowerCase() : "";
            String qDigits = qLower.replaceAll("[^0-9]", "");
            Set<String> seen = new HashSet<>();
            Cursor cursor = null;
            try {
                String[] projection = new String[]{
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    ContactsContract.CommonDataKinds.Phone.NUMBER
                };
                cursor = getContentResolver().query(
                    ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                    projection,
                    null,
                    null,
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " ASC"
                );
                if (cursor != null) {
                    int nameIdx = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME);
                    int numIdx = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER);
                    while (cursor.moveToNext() && out.length() < maxItems) {
                        String name = (nameIdx >= 0 && !cursor.isNull(nameIdx)) ? cursor.getString(nameIdx) : "";
                        String phone = (numIdx >= 0 && !cursor.isNull(numIdx)) ? cursor.getString(numIdx) : "";
                        if (name == null) name = "";
                        if (phone == null) phone = "";
                        name = name.trim();
                        phone = phone.trim();
                        String digits = phone.replaceAll("[^0-9]", "");
                        if (digits.length() < 5) continue;
                        if (!qLower.isEmpty()) {
                            boolean matchName = name.toLowerCase().contains(qLower);
                            boolean matchDigits = !qDigits.isEmpty() && digits.contains(qDigits);
                            if (!matchName && !matchDigits) continue;
                        }
                        String tail = digits.length() > 9 ? digits.substring(digits.length() - 9) : digits;
                        String dedupKey = name.toLowerCase() + "|" + tail;
                        if (seen.contains(dedupKey)) continue;
                        seen.add(dedupKey);
                        JSONObject item = new JSONObject();
                        item.put("name", name.isEmpty() ? phone : name);
                        item.put("phone", phone);
                        out.put(item);
                    }
                }
            } catch (Exception ignored) {
                // Return whatever contacts were collected safely
            } finally {
                if (cursor != null) {
                    try {
                        cursor.close();
                    } catch (Exception ignored) {
                        // ignore close error
                    }
                }
            }
            return out.toString();
        }
    }

    private void emitNativeVoiceResult(String bestText, String errorCode, JSONArray alternatives) {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final WebView wv = this.bridge.getWebView();
        final String safeBest = JSONObject.quote(bestText != null ? bestText : "");
        final String safeErr = JSONObject.quote(errorCode != null ? errorCode : "");
        final String safeAlts = alternatives != null ? alternatives.toString() : "[]";
        final String js = "try{if(window.__amhOnNativeVoiceResult){window.__amhOnNativeVoiceResult("
            + safeBest + "," + safeErr + "," + safeAlts + ");}}catch(_e){}";
        runOnUiThread(() -> wv.evaluateJavascript(js, null));
    }

    private void emitNativeVoicePartial(String partialText) {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final WebView wv = this.bridge.getWebView();
        final String safePartial = JSONObject.quote(partialText != null ? partialText : "");
        final String js = "try{if(window.__amhOnNativeVoicePartial){window.__amhOnNativeVoicePartial("
            + safePartial + ");}}catch(_e){}";
        runOnUiThread(() -> wv.evaluateJavascript(js, null));
    }

    private void cleanupSpeechRecognizer() {
        if (mSpeechRecognizer != null) {
            try {
                mSpeechRecognizer.stopListening();
            } catch (Exception ignored) {
                // ignore stop error
            }
            try {
                mSpeechRecognizer.cancel();
            } catch (Exception ignored) {
                // ignore cancel error
            }
            try {
                mSpeechRecognizer.destroy();
            } catch (Exception ignored) {
                // ignore destroy error
            }
            mSpeechRecognizer = null;
        }
    }

    public class NativeVoiceBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            try {
                if (hasOnDeviceEngine() || SpeechRecognizer.isRecognitionAvailable(MainActivity.this)) {
                    return true;
                }
                Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                return intent.resolveActivity(getPackageManager()) != null;
            } catch (Exception ignored) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean hasOnDeviceEngine() {
            try {
                return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    && SpeechRecognizer.isOnDeviceRecognitionAvailable(MainActivity.this);
            } catch (Exception ignored) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean hasMicPermission() {
            return ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public boolean requestMicPermission() {
            if (hasMicPermission()) return true;
            runOnUiThread(() -> {
                try {
                    ActivityCompat.requestPermissions(
                        MainActivity.this,
                        new String[]{Manifest.permission.RECORD_AUDIO},
                        AMH_PERMISSION_REQ_CODE
                    );
                } catch (Exception ignored) {
                    // ignore permission request error
                }
            });
            return false;
        }

        @JavascriptInterface
        public boolean openOfflineVoiceSettings() {
            try {
                Intent intent = new Intent(Settings.ACTION_VOICE_INPUT_SETTINGS);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                return true;
            } catch (Exception ignored) {
                try {
                    Intent fallback = new Intent(Settings.ACTION_SETTINGS);
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(fallback);
                    return true;
                } catch (Exception ignored2) {
                    return false;
                }
            }
        }

        @JavascriptInterface
        public void stopListening() {
            runOnUiThread(() -> {
                cleanupSpeechRecognizer();
                emitNativeVoiceResult("", "cancelled", new JSONArray());
            });
        }

        @JavascriptInterface
        public boolean startOfflineListening(String lang) {
            final String targetLang = (lang != null && !lang.trim().isEmpty()) ? lang.trim() : "ar-YE";
            if (!hasMicPermission()) {
                requestMicPermission();
                emitNativeVoiceResult("", "permission_needed", new JSONArray());
                return false;
            }
            runOnUiThread(() -> {
                try {
                    cleanupSpeechRecognizer();
                    SpeechRecognizer sr = null;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                            && SpeechRecognizer.isOnDeviceRecognitionAvailable(MainActivity.this)) {
                        sr = SpeechRecognizer.createOnDeviceSpeechRecognizer(MainActivity.this);
                    } else if (SpeechRecognizer.isRecognitionAvailable(MainActivity.this)) {
                        sr = SpeechRecognizer.createSpeechRecognizer(MainActivity.this);
                    }
                    if (sr == null) {
                        // Fall back to RecognizerIntent dialog with EXTRA_PREFER_OFFLINE = true
                        startListening(targetLang, true);
                        return;
                    }
                    mSpeechRecognizer = sr;
                    sr.setRecognitionListener(new RecognitionListener() {
                        @Override
                        public void onReadyForSpeech(Bundle params) {
                            emitNativeVoicePartial("");
                        }

                        @Override
                        public void onBeginningOfSpeech() {}

                        @Override
                        public void onRmsChanged(float rmsdB) {}

                        @Override
                        public void onBufferReceived(byte[] buffer) {}

                        @Override
                        public void onEndOfSpeech() {}

                        @Override
                        public void onError(int error) {
                            cleanupSpeechRecognizer();
                            String code = "error";
                            if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                                code = "empty";
                            } else if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                                code = "permission_needed";
                            } else if (error == SpeechRecognizer.ERROR_NETWORK
                                    || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT
                                    || error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED
                                    || error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE) {
                                code = "offline_pack_missing";
                            } else if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) {
                                code = "busy";
                            }
                            emitNativeVoiceResult("", code, new JSONArray());
                        }

                        @Override
                        public void onResults(Bundle results) {
                            cleanupSpeechRecognizer();
                            ArrayList<String> matches = results != null
                                ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                                : null;
                            if (matches == null || matches.isEmpty()) {
                                emitNativeVoiceResult("", "empty", new JSONArray());
                                return;
                            }
                            JSONArray alts = new JSONArray();
                            for (String m : matches) {
                                if (m != null && !m.trim().isEmpty()) {
                                    alts.put(m.trim());
                                }
                            }
                            String best = alts.length() > 0 ? alts.optString(0, "") : "";
                            if (best.isEmpty()) {
                                emitNativeVoiceResult("", "empty", new JSONArray());
                            } else {
                                emitNativeVoiceResult(best, "", alts);
                            }
                        }

                        @Override
                        public void onPartialResults(Bundle partialResults) {
                            ArrayList<String> partials = partialResults != null
                                ? partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                                : null;
                            if (partials != null && !partials.isEmpty()) {
                                String first = partials.get(0);
                                if (first != null && !first.trim().isEmpty()) {
                                    emitNativeVoicePartial(first.trim());
                                }
                            }
                        }

                        @Override
                        public void onEvent(int eventType, Bundle params) {}
                    });

                    Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, targetLang);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, targetLang);
                    intent.putExtra(RecognizerIntent.EXTRA_ONLY_RETURN_LANGUAGE_PREFERENCE, false);
                    intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                    intent.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
                    intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5);
                    intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
                    sr.startListening(intent);
                } catch (Exception ex) {
                    cleanupSpeechRecognizer();
                    startListening(targetLang, true);
                }
            });
            return true;
        }

        @JavascriptInterface
        public boolean startListening(String lang) {
            return startListening(lang, true);
        }

        @JavascriptInterface
        public boolean startListening(String lang, boolean preferOffline) {
            final String targetLang = (lang != null && !lang.trim().isEmpty()) ? lang.trim() : "ar-YE";
            runOnUiThread(() -> {
                try {
                    cleanupSpeechRecognizer();
                    if (mVoiceLauncher == null) {
                        emitNativeVoiceResult("", "unavailable", new JSONArray());
                        return;
                    }
                    Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, targetLang);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, targetLang);
                    intent.putExtra(RecognizerIntent.EXTRA_ONLY_RETURN_LANGUAGE_PREFERENCE, false);
                    intent.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, preferOffline);
                    intent.putExtra(RecognizerIntent.EXTRA_PROMPT, preferOffline ? "تحدث بالأمر الصوتي (وضع بدون نت)..." : "تحدث بالأمر الصوتي الآن...");
                    intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5);
                    if (intent.resolveActivity(getPackageManager()) == null) {
                        emitNativeVoiceResult("", "unavailable", new JSONArray());
                        return;
                    }
                    mVoiceLauncher.launch(intent);
                } catch (ActivityNotFoundException ex) {
                    emitNativeVoiceResult("", "unavailable", new JSONArray());
                } catch (Exception ex) {
                    emitNativeVoiceResult("", "error", new JSONArray());
                }
            });
            return true;
        }
    }

    public class NativeSchedulerBridge {
        @JavascriptInterface
        public boolean scheduleMessage(
                String id,
                String channel,
                String phone,
                String recipientName,
                String message,
                long triggerAtMs,
                String simSlot) {
            try {
                if (id == null || id.trim().isEmpty() || triggerAtMs <= 0L) return false;
                String cleanId = id.trim();
                String cleanChannel = (channel != null && !channel.trim().isEmpty()) ? channel.trim() : "sms";
                String cleanPhone = phone != null ? phone.trim() : "";
                String cleanName = recipientName != null ? recipientName.trim() : cleanPhone;
                String cleanMsg = message != null ? message.trim() : "";
                String cleanSim = (simSlot != null && !simSlot.trim().isEmpty()) ? simSlot.trim() : "default";

                JSONObject job = new JSONObject();
                job.put("id", cleanId);
                job.put("channel", cleanChannel);
                job.put("phone", cleanPhone);
                job.put("recipientName", cleanName);
                job.put("message", cleanMsg);
                job.put("triggerAtMs", triggerAtMs);
                job.put("simSlot", cleanSim);
                job.put("status", "pending");
                job.put("createdAtMs", System.currentTimeMillis());

                ScheduledMessageReceiver.saveOrUpdateJob(MainActivity.this, job);
                return ScheduledMessageReceiver.scheduleAlarm(MainActivity.this, cleanId, triggerAtMs);
            } catch (Exception ignored) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean cancelMessage(String id) {
            if (id == null || id.trim().isEmpty()) return false;
            try {
                ScheduledMessageReceiver.cancelAlarm(MainActivity.this, id.trim());
                ScheduledMessageReceiver.removeJob(MainActivity.this, id.trim());
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }

        @JavascriptInterface
        public String getScheduledMessagesJson() {
            return ScheduledMessageReceiver.loadAllJobs(MainActivity.this).toString();
        }

        @JavascriptInterface
        public void clearCompletedMessages() {
            ScheduledMessageReceiver.clearNonPendingJobs(MainActivity.this);
        }

        @JavascriptInterface
        public boolean canScheduleExact() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
            try {
                AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
                return am == null || am.canScheduleExactAlarms();
            } catch (Exception ignored) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean openExactAlarmSettings() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                try {
                    Intent intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
                    intent.setData(Uri.parse("package:" + getPackageName()));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                    return true;
                } catch (Exception ignored) {
                    return false;
                }
            }
            return false;
        }
    }

    public class NativeNotifyBridge {
        private static final String CHANNEL_ID = "amh_call_reminders";
        private static final String CHANNEL_NAME = "تذكيرات المكالمات والديون";

        public void ensureCallReminderChannel() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null) return;
                if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                    NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID,
                        CHANNEL_NAME,
                        NotificationManager.IMPORTANCE_HIGH
                    );
                    channel.setDescription("تذكيرات المكالمات والمتابعات والديون مع صوت واهتزاز");
                    channel.enableLights(true);
                    channel.enableVibration(true);
                    channel.setShowBadge(true);
                    channel.setVibrationPattern(new long[]{0L, 250L, 120L, 250L, 120L, 300L});
                    channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                    Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
                    if (soundUri != null) {
                        AudioAttributes attrs = new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build();
                        channel.setSound(soundUri, attrs);
                    }
                    nm.createNotificationChannel(channel);
                }
            }
        }

        @JavascriptInterface
        public boolean hasPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                return ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED;
            }
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            return nm == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.N || nm.areNotificationsEnabled();
        }

        @JavascriptInterface
        public boolean requestPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED) {
                    ensureCallReminderChannel();
                    return true;
                }
                runOnUiThread(() -> {
                    try {
                        ActivityCompat.requestPermissions(
                            MainActivity.this,
                            new String[]{Manifest.permission.POST_NOTIFICATIONS},
                            AMH_PERMISSION_REQ_CODE
                        );
                    } catch (Exception ignored) {
                        // ignore permission dialog failure
                    }
                });
                return false;
            }
            ensureCallReminderChannel();
            return true;
        }

        private boolean postSystemNotification(int notifId, String title, String body, String phone, boolean isCall) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
                    requestPermission();
                    return false;
                }
                ensureCallReminderChannel();
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null) return false;

                Intent launchIntent = new Intent(MainActivity.this, MainActivity.class);
                launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                if (phone != null && !phone.trim().isEmpty()) {
                    launchIntent.putExtra("amh_reminder_phone", phone.trim());
                }
                int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    piFlags |= PendingIntent.FLAG_IMMUTABLE;
                }
                PendingIntent openAppIntent = PendingIntent.getActivity(
                    MainActivity.this,
                    Math.abs(notifId),
                    launchIntent,
                    piFlags
                );

                String safeTitle = (title != null && !title.trim().isEmpty()) ? title.trim() : "AMH — تذكير";
                String safeBody = (body != null && !body.trim().isEmpty()) ? body.trim() : safeTitle;
                Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);

                int smallIconRes = getResources().getIdentifier("ic_stat_amh", "drawable", getPackageName());
                if (smallIconRes == 0) smallIconRes = getApplicationInfo().icon;
                if (smallIconRes == 0) smallIconRes = android.R.drawable.stat_notify_more;

                NotificationCompat.Builder builder = new NotificationCompat.Builder(MainActivity.this, CHANNEL_ID)
                    .setSmallIcon(smallIconRes)
                    .setColor(0xFFD9B23B)
                    .setContentTitle(safeTitle)
                    .setContentText(safeBody)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
                    .setPriority(isCall ? NotificationCompat.PRIORITY_MAX : NotificationCompat.PRIORITY_HIGH)
                    .setCategory(isCall ? NotificationCompat.CATEGORY_CALL : NotificationCompat.CATEGORY_REMINDER)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setDefaults(NotificationCompat.DEFAULT_ALL)
                    .setVibrate(new long[]{0L, 250L, 120L, 250L, 120L, 300L})
                    .setAutoCancel(true)
                    .setOnlyAlertOnce(false)
                    .setNumber(1)
                    .setContentIntent(openAppIntent);

                try {
                    if (getApplicationInfo().icon != 0) {
                        builder.setLargeIcon(BitmapFactory.decodeResource(getResources(), getApplicationInfo().icon));
                    }
                } catch (Exception ignored) {
                    // ignore adaptive icon decode error
                }

                if (soundUri != null) {
                    builder.setSound(soundUri);
                }

                String cleanPhone = phone != null ? phone.replaceAll("[^0-9+]", "") : "";
                if (!cleanPhone.isEmpty()) {
                    Intent dialIntent = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + cleanPhone));
                    dialIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    PendingIntent dialPending = PendingIntent.getActivity(
                        MainActivity.this,
                        Math.abs(notifId) + 1000,
                        dialIntent,
                        piFlags
                    );
                    builder.addAction(android.R.drawable.ic_menu_call, "اتصال الآن", dialPending);
                }

                nm.notify(notifId, builder.build());
                return true;
            } catch (Exception ex) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean showCallReminder(String id, String title, String body, String phone) {
            int notifId = (id != null && !id.trim().isEmpty())
                ? Math.abs(id.trim().hashCode())
                : (int) (System.currentTimeMillis() & 0x7fffffff);
            return postSystemNotification(notifId, title, body, phone, true);
        }

        @JavascriptInterface
        public boolean showNotification(String title, String body, String tag) {
            int notifId = (tag != null && !tag.trim().isEmpty())
                ? Math.abs(tag.trim().hashCode())
                : (int) (System.currentTimeMillis() & 0x7fffffff);
            return postSystemNotification(notifId, title, body, "", false);
        }
    }

    public class NativeFileBridge {
        private String sanitizeName(String raw) {
            if (raw == null || raw.trim().isEmpty()) return "AMH-Export.csv";
            StringBuilder sb = new StringBuilder();
            String trimmed = raw.trim();
            for (int i = 0; i < trimmed.length(); i++) {
                char ch = trimmed.charAt(i);
                if (ch < 32 || ch == '/' || ch == 92 || ch == ':' || ch == '*' || ch == '?' || ch == '"' || ch == '<' || ch == '>' || ch == '|') {
                    sb.append('_');
                } else {
                    sb.append(ch);
                }
            }
            String cleaned = sb.toString().trim();
            return cleaned.isEmpty() ? "AMH-Export.csv" : cleaned;
        }

        private String normalizeMime(String mimeType) {
            if (mimeType == null || mimeType.trim().isEmpty()) return "application/octet-stream";
            String base = mimeType.split(";")[0].trim().toLowerCase();
            return base.isEmpty() ? "application/octet-stream" : base;
        }

        private String withTimestampSuffix(String safeName) {
            int dot = safeName.lastIndexOf('.');
            String stamp = "_" + (System.currentTimeMillis() % 100000);
            if (dot > 0) return safeName.substring(0, dot) + stamp + safeName.substring(dot);
            return safeName + stamp;
        }

        private boolean writeViaMediaStore(Uri collectionUri, String relativeDir, String displayName, String mime, byte[] bytes) {
            try {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, displayName);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativeDir);
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                ContentResolver resolver = getContentResolver();
                Uri uri = resolver.insert(collectionUri, values);
                if (uri == null) return false;
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) {
                        resolver.delete(uri, null, null);
                        return false;
                    }
                    out.write(bytes);
                    out.flush();
                }
                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(uri, done, null, null);
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }

        private boolean writeBytesToDownloads(String fileName, String mimeType, byte[] bytes) {
            String safeName = sanitizeName(fileName);
            String cleanMime = normalizeMime(mimeType);
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    List<String> mimes = new ArrayList<>();
                    mimes.add(cleanMime);
                    if ("text/csv".equals(cleanMime)) {
                        mimes.add("text/comma-separated-values");
                        mimes.add("text/plain");
                    }
                    mimes.add("application/octet-stream");
                    String dlDir = Environment.DIRECTORY_DOWNLOADS + "/AMH";
                    String docDir = Environment.DIRECTORY_DOCUMENTS + "/AMH";
                    String savedName = safeName;
                    boolean ok = false;
                    for (String m : mimes) {
                        if (writeViaMediaStore(MediaStore.Downloads.EXTERNAL_CONTENT_URI, dlDir, safeName, m, bytes)) {
                            ok = true;
                            break;
                        }
                        String uniqueName = withTimestampSuffix(safeName);
                        if (writeViaMediaStore(MediaStore.Downloads.EXTERNAL_CONTENT_URI, dlDir, uniqueName, m, bytes)) {
                            savedName = uniqueName;
                            ok = true;
                            break;
                        }
                    }
                    if (!ok) {
                        for (String m : mimes) {
                            if (writeViaMediaStore(MediaStore.Files.getContentUri("external"), docDir, safeName, m, bytes)) {
                                ok = true;
                                break;
                            }
                        }
                    }
                    if (!ok) return false;
                    final String toastName = savedName;
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, "تم حفظ الملف في التنزيلات/AMH: " + toastName, Toast.LENGTH_LONG).show());
                    return true;
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "AMH");
                    if (!dir.exists()) dir.mkdirs();
                    File target = new File(dir, safeName);
                    if (target.exists()) target = new File(dir, withTimestampSuffix(safeName));
                    try (FileOutputStream fos = new FileOutputStream(target)) {
                        fos.write(bytes);
                        fos.flush();
                    }
                    MediaScannerConnection.scanFile(MainActivity.this, new String[]{target.getAbsolutePath()}, new String[]{cleanMime}, null);
                    final String toastName = target.getName();
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, "تم حفظ الملف في التنزيلات/AMH: " + toastName, Toast.LENGTH_LONG).show());
                    return true;
                }
            } catch (Exception ex) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean saveFile(String fileName, String mimeType, String content) {
            if (content == null) return false;
            return writeBytesToDownloads(fileName, mimeType, content.getBytes(StandardCharsets.UTF_8));
        }

        @JavascriptInterface
        public boolean saveBase64File(String fileName, String mimeType, String base64Data) {
            if (base64Data == null || base64Data.trim().isEmpty()) return false;
            try {
                String clean = base64Data.contains(",") ? base64Data.substring(base64Data.indexOf(",") + 1) : base64Data;
                byte[] decoded = Base64.decode(clean, Base64.DEFAULT);
                return writeBytesToDownloads(fileName, mimeType, decoded);
            } catch (Exception ex) {
                return false;
            }
        }
    }

    private void configureWebViewForAuth(WebView webView) {
        WebSettings settings = webView.getSettings();
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSupportMultipleWindows(false);
        String ua = settings.getUserAgentString();
        if (ua != null) {
            settings.setUserAgentString(ua.replace("; wv)", ")").replace("Version/4.0 ", ""));
        }
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            cookieManager.setAcceptThirdPartyCookies(webView, true);
        }
    }

    private void forwardAuthIntentToWebView(Intent intent) {
        if (intent == null || intent.getData() == null || this.bridge == null || this.bridge.getWebView() == null) {
            return;
        }
        Uri data = intent.getData();
        if ("amh".equals(data.getScheme()) && "auth".equals(data.getHost())) {
            final String fragment = data.getFragment();
            if (fragment != null && (fragment.contains("amh_id_token=") || fragment.contains("amh_access_token="))) {
                runOnUiThread(() -> {
                    WebView wv = this.bridge.getWebView();
                    if (wv != null) {
                        String safeFragLit = JSONObject.quote(fragment);
                        String js = "(function(){if(typeof window.__AMH_CONSUME_AUTH_HASH__==='function'){try{window.__AMH_CONSUME_AUTH_HASH__(" + safeFragLit + ");return 'handled';}catch(e){}}return 'fallback';})();";
                        wv.evaluateJavascript(js, (res) -> {
                            if (res == null || !res.contains("handled")) {
                                wv.loadUrl("${authReturnUrl}" + fragment);
                            }
                        });
                    }
                });
            }
        }
    }

    private boolean handleExternalSchemeUri(String url) {
        if (url == null || url.trim().isEmpty()) return false;
        String lower = url.trim().toLowerCase();
        if (lower.startsWith("http://localhost") || lower.startsWith("https://localhost") || lower.startsWith("capacitor://")) {
            return false;
        }
        if (lower.startsWith("amh://auth")) {
            forwardAuthIntentToWebView(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            return true;
        }
        if (lower.startsWith("whatsapp://")) {
            try {
                Uri parsed = Uri.parse(url);
                String phone = parsed.getQueryParameter("phone");
                String text = parsed.getQueryParameter("text");
                if (new NativeSmsBridge().openWhatsAppDirect(phone, text, "com.whatsapp")) {
                    return true;
                }
            } catch (Exception ignored) {
                // Fall through to generic handler
            }
        }
        if (lower.startsWith("whatsapp://")
                || lower.startsWith("https://wa.me/")
                || lower.startsWith("http://wa.me/")
                || lower.startsWith("https://api.whatsapp.com/")
                || lower.startsWith("http://api.whatsapp.com/")
                || lower.startsWith("tel:")
                || lower.startsWith("sms:")
                || lower.startsWith("smsto:")
                || lower.startsWith("mailto:")) {
            try {
                Intent extIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                extIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(extIntent);
            } catch (ActivityNotFoundException ex) {
                if (lower.startsWith("whatsapp://send")) {
                    try {
                        Uri parsed = Uri.parse(url);
                        String phone = parsed.getQueryParameter("phone");
                        String text = parsed.getQueryParameter("text");
                        StringBuilder waUrl = new StringBuilder("https://wa.me/");
                        if (phone != null) waUrl.append(phone.replaceAll("[^0-9]", ""));
                        if (text != null && !text.isEmpty()) waUrl.append("?text=").append(Uri.encode(text));
                        Intent fbIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(waUrl.toString()));
                        fbIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(fbIntent);
                        return true;
                    } catch (Exception ignored) {
                    }
                }
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "التطبيق المطلوب غير مثبت على هذا الهاتف", Toast.LENGTH_SHORT).show());
            } catch (Exception ignored) {
            }
            return true;
        }
        if (lower.startsWith("intent://")) {
            try {
                Intent parsedIntent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                if (parsedIntent != null) {
                    parsedIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    try {
                        startActivity(parsedIntent);
                    } catch (ActivityNotFoundException ex) {
                        String fallback = parsedIntent.getStringExtra("browser_fallback_url");
                        if (fallback != null && fallback.startsWith("http")) {
                            Intent fb = new Intent(Intent.ACTION_VIEW, Uri.parse(fallback));
                            fb.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(fb);
                        } else {
                            runOnUiThread(() -> Toast.makeText(MainActivity.this, "التطبيق المطلوب غير مثبت على هذا الهاتف", Toast.LENGTH_SHORT).show());
                        }
                    }
                    return true;
                }
            } catch (Exception ignored) {
            }
            return true;
        }
        return false;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        forwardAuthIntentToWebView(intent);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        mFileChooserLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                if (mFilePathCallback == null) return;
                Uri[] results = null;
                if (result != null && result.getResultCode() == android.app.Activity.RESULT_OK && result.getData() != null) {
                    Intent data = result.getData();
                    if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                        int count = data.getClipData().getItemCount();
                        results = new Uri[count];
                        for (int i = 0; i < count; i++) {
                            results[i] = data.getClipData().getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        results = new Uri[]{ data.getData() };
                    }
                }
                mFilePathCallback.onReceiveValue(results);
                mFilePathCallback = null;
            }
        );
        mVoiceLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                if (result == null || result.getResultCode() != android.app.Activity.RESULT_OK || result.getData() == null) {
                    emitNativeVoiceResult("", "cancelled", new JSONArray());
                    return;
                }
                ArrayList<String> matches = result.getData().getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
                if (matches == null || matches.isEmpty()) {
                    emitNativeVoiceResult("", "empty", new JSONArray());
                    return;
                }
                JSONArray alts = new JSONArray();
                for (String m : matches) {
                    if (m != null && !m.trim().isEmpty()) {
                        alts.put(m.trim());
                    }
                }
                String best = alts.length() > 0 ? alts.optString(0, "") : "";
                if (best.isEmpty()) {
                    emitNativeVoiceResult("", "empty", new JSONArray());
                } else {
                    emitNativeVoiceResult(best, "", alts);
                }
            }
        );
        super.onCreate(savedInstanceState);
        NativeNotifyBridge notifyBridge = new NativeNotifyBridge();
        notifyBridge.ensureCallReminderChannel();
        requestAllEmbeddedPermissions();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView wv = this.bridge.getWebView();
            configureWebViewForAuth(wv);
            NativeFileBridge fileBridge = new NativeFileBridge();
            wv.addJavascriptInterface(new NativeSmsBridge(), "AMHNativeSms");
            wv.addJavascriptInterface(notifyBridge, "AMHNativeNotify");
            wv.addJavascriptInterface(fileBridge, "AMHNativeFiles");
            wv.addJavascriptInterface(new NativeContactsBridge(), "AMHNativeContacts");
            wv.addJavascriptInterface(new NativeVoiceBridge(), "AMHNativeVoice");
            wv.addJavascriptInterface(new NativeSchedulerBridge(), "AMHNativeScheduler");
            wv.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
                if (url == null) return;
                String rawMime = (mimetype != null && !mimetype.trim().isEmpty()) ? mimetype : "application/octet-stream";
                String cleanMime = rawMime.split(";")[0].trim().toLowerCase();
                String guessed = URLUtil.guessFileName(url, contentDisposition, cleanMime);
                if (guessed == null || guessed.trim().isEmpty() || "downloadfile.bin".equalsIgnoreCase(guessed) || guessed.endsWith(".bin")) {
                    String ext = ".dat";
                    if (cleanMime.contains("csv")) ext = ".csv";
                    else if (cleanMime.contains("json")) ext = ".json";
                    else if (cleanMime.contains("pdf")) ext = ".pdf";
                    else if (cleanMime.contains("text/plain")) ext = ".txt";
                    guessed = "AMH-Export-" + System.currentTimeMillis() + ext;
                }
                if (url.startsWith("data:")) {
                    if (url.contains(";base64,")) {
                        fileBridge.saveBase64File(guessed, cleanMime, url);
                    } else {
                        int comma = url.indexOf(",");
                        if (comma >= 0) {
                            fileBridge.saveFile(guessed, cleanMime, Uri.decode(url.substring(comma + 1)));
                        }
                    }
                    return;
                }
                if (url.startsWith("blob:")) {
                    String safeUrlLit = JSONObject.quote(url);
                    String safeNameLit = JSONObject.quote(guessed);
                    String safeMimeLit = JSONObject.quote(cleanMime);
                    String js = "(function(){fetch(" + safeUrlLit + ").then(function(r){return r.blob();}).then(function(b){var fr=new FileReader();fr.onload=function(){if(window.AMHNativeFiles){window.AMHNativeFiles.saveBase64File(" + safeNameLit + "," + safeMimeLit + ",fr.result);}};fr.readAsDataURL(b);}).catch(function(){});})();";
                    runOnUiThread(() -> wv.evaluateJavascript(js, null));
                    return;
                }
                if (url.startsWith("https://") || url.startsWith("http://")) {
                    try {
                        DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                        req.setMimeType(cleanMime);
                        String cookies = CookieManager.getInstance().getCookie(url);
                        if (cookies != null && !cookies.isEmpty()) {
                            req.addRequestHeader("cookie", cookies);
                        }
                        if (userAgent != null && !userAgent.isEmpty()) {
                            req.addRequestHeader("User-Agent", userAgent);
                        }
                        req.setTitle(guessed);
                        req.setDescription("جارٍ تنزيل الملف من AMH للمحاسبة");
                        req.allowScanningByMediaScanner();
                        req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                        req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "AMH/" + guessed);
                        DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                        if (dm != null) {
                            dm.enqueue(req);
                            final String savedLabel = guessed;
                            runOnUiThread(() -> Toast.makeText(MainActivity.this, "بدأ تنزيل الملف: " + savedLabel, Toast.LENGTH_SHORT).show());
                            return;
                        }
                    } catch (Exception ignored) {
                        // Fall through to external browser/intent handler
                    }
                    try {
                        Intent dlIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                        dlIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(dlIntent);
                    } catch (Exception ignored) {
                        runOnUiThread(() -> Toast.makeText(MainActivity.this, "تعذر بدء تنزيل الملف", Toast.LENGTH_SHORT).show());
                    }
                }
            });
            wv.setWebViewClient(new BridgeWebViewClient(this.bridge) {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    if (request != null && request.getUrl() != null) {
                        if (handleExternalSchemeUri(request.getUrl().toString())) {
                            return true;
                        }
                    }
                    return super.shouldOverrideUrlLoading(view, request);
                }

                @SuppressWarnings("deprecation")
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, String url) {
                    if (handleExternalSchemeUri(url)) {
                        return true;
                    }
                    return super.shouldOverrideUrlLoading(view, url);
                }
            });
            wv.setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
                @Override
                public boolean onShowFileChooser(
                        WebView webView,
                        ValueCallback<Uri[]> filePathCallback,
                        FileChooserParams fileChooserParams) {
                    if (mFilePathCallback != null) {
                        mFilePathCallback.onReceiveValue(null);
                        mFilePathCallback = null;
                    }
                    mFilePathCallback = filePathCallback;
                    try {
                        Intent contentIntent = new Intent(Intent.ACTION_GET_CONTENT);
                        contentIntent.addCategory(Intent.CATEGORY_OPENABLE);
                        contentIntent.setType("*/*");
                        contentIntent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                            "application/gzip",
                            "application/x-gzip",
                            "application/json",
                            "application/octet-stream",
                            "*/*"
                        });
                        Intent chooser = Intent.createChooser(
                            contentIntent,
                            "اختر ملف النسخة الاحتياطية (البلوتوث / التنزيلات / واتساب)"
                        );
                        mFileChooserLauncher.launch(chooser);
                        return true;
                    } catch (Exception ex) {
                        mFilePathCallback = null;
                        return super.onShowFileChooser(webView, filePathCallback, fileChooserParams);
                    }
                }

                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    Uri origin = request != null ? request.getOrigin() : null;
                    boolean trustedOrigin = origin != null
                        && "https".equalsIgnoreCase(origin.getScheme())
                        && "localhost".equalsIgnoreCase(origin.getHost());
                    runOnUiThread(() -> {
                        if (trustedOrigin) {
                            request.grant(request.getResources());
                        } else if (request != null) {
                            request.deny();
                        }
                    });
                }
            });
            forwardAuthIntentToWebView(getIntent());
        }
    }

    private void requestAllEmbeddedPermissions() {
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.SEND_SMS);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.READ_PHONE_STATE);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.READ_CONTACTS);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CALL_PHONE) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CALL_PHONE);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS);
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_MEDIA_IMAGES) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.READ_MEDIA_IMAGES);
            }
        } else {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
            }
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), AMH_PERMISSION_REQ_CODE);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            final WebView wv = this.bridge.getWebView();
            runOnUiThread(() -> wv.evaluateJavascript("try{if(window.__amhOnNativePermissionsChanged){window.__amhOnNativePermissionsChanged();}}catch(_e){}", null));
        }
    }

    @Override
    public void onDestroy() {
        cleanupSpeechRecognizer();
        super.onDestroy();
    }
}
`;
}

function buildScheduledMessageReceiverJava(packageName) {
  return `package ${packageName};

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.telephony.SmsManager;
import android.telephony.SubscriptionInfo;
import android.telephony.SubscriptionManager;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

public class ScheduledMessageReceiver extends BroadcastReceiver {
    public static final String ACTION_FIRE_SCHEDULED_MSG = "com.amh.ACTION_FIRE_SCHEDULED_MSG";
    public static final String EXTRA_JOB_ID = "amh_job_id";
    private static final String PREFS_NAME = "amh_scheduled_msgs";
    private static final String KEY_JOBS = "jobs_json";
    private static final String CHANNEL_ID = "amh_scheduled_messages";
    private static final String CHANNEL_NAME = "الرسائل المجدولة";

    public static synchronized JSONArray loadAllJobs(Context ctx) {
        try {
            SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String raw = sp.getString(KEY_JOBS, "[]");
            return new JSONArray(raw != null ? raw : "[]");
        } catch (Exception ignored) {
            return new JSONArray();
        }
    }

    private static synchronized void saveAllJobs(Context ctx, JSONArray arr) {
        try {
            SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            sp.edit().putString(KEY_JOBS, arr.toString()).apply();
        } catch (Exception ignored) {
            // ignore pref write error
        }
    }

    public static synchronized void saveOrUpdateJob(Context ctx, JSONObject newJob) {
        String id = newJob.optString("id", "");
        if (id.isEmpty()) return;
        JSONArray existing = loadAllJobs(ctx);
        JSONArray next = new JSONArray();
        boolean replaced = false;
        for (int i = 0; i < existing.length(); i++) {
            JSONObject item = existing.optJSONObject(i);
            if (item == null) continue;
            if (id.equals(item.optString("id", ""))) {
                next.put(newJob);
                replaced = true;
            } else {
                next.put(item);
            }
        }
        if (!replaced) next.put(newJob);
        saveAllJobs(ctx, next);
    }

    public static synchronized void removeJob(Context ctx, String id) {
        if (id == null || id.isEmpty()) return;
        JSONArray existing = loadAllJobs(ctx);
        JSONArray next = new JSONArray();
        for (int i = 0; i < existing.length(); i++) {
            JSONObject item = existing.optJSONObject(i);
            if (item != null && !id.equals(item.optString("id", ""))) {
                next.put(item);
            }
        }
        saveAllJobs(ctx, next);
    }

    public static synchronized void clearNonPendingJobs(Context ctx) {
        JSONArray existing = loadAllJobs(ctx);
        JSONArray next = new JSONArray();
        for (int i = 0; i < existing.length(); i++) {
            JSONObject item = existing.optJSONObject(i);
            if (item != null && "pending".equals(item.optString("status", ""))) {
                next.put(item);
            }
        }
        saveAllJobs(ctx, next);
    }

    public static synchronized JSONObject findJob(Context ctx, String id) {
        JSONArray existing = loadAllJobs(ctx);
        for (int i = 0; i < existing.length(); i++) {
            JSONObject item = existing.optJSONObject(i);
            if (item != null && id.equals(item.optString("id", ""))) {
                return item;
            }
        }
        return null;
    }

    private static int requestCodeForId(String id) {
        int h = id != null ? id.hashCode() : 1001;
        return Math.abs(h == Integer.MIN_VALUE ? 1001 : h);
    }

    private static PendingIntent buildAlarmPendingIntent(Context ctx, String id) {
        Intent intent = new Intent(ctx, ScheduledMessageReceiver.class);
        intent.setAction(ACTION_FIRE_SCHEDULED_MSG);
        intent.putExtra(EXTRA_JOB_ID, id);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getBroadcast(ctx, requestCodeForId(id), intent, flags);
    }

    public static boolean scheduleAlarm(Context ctx, String id, long triggerAtMs) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return false;
            PendingIntent pi = buildAlarmPendingIntent(ctx, id);
            long target = Math.max(System.currentTimeMillis() + 1000L, triggerAtMs);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (am.canScheduleExactAlarms()) {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, target, pi);
                } else {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, target, pi);
                }
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, target, pi);
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                am.setExact(AlarmManager.RTC_WAKEUP, target, pi);
            } else {
                am.set(AlarmManager.RTC_WAKEUP, target, pi);
            }
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    public static void cancelAlarm(Context ctx, String id) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            am.cancel(buildAlarmPendingIntent(ctx, id));
        } catch (Exception ignored) {
            // ignore cancel failure
        }
    }

    private void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                CHANNEL_NAME,
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("تنبيهات وتأكيدات الرسائل المجدولة SMS وواتساب");
            channel.enableLights(true);
            channel.enableVibration(true);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            if (soundUri != null) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
                channel.setSound(soundUri, attrs);
            }
            nm.createNotificationChannel(channel);
        }
    }

    private void postNotification(Context ctx, int notifId, String title, String body, PendingIntent contentIntent) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
                return;
            }
            ensureChannel(ctx);
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            int smallIcon = ctx.getResources().getIdentifier("ic_stat_amh", "drawable", ctx.getPackageName());
            if (smallIcon == 0) {
                smallIcon = android.R.drawable.ic_dialog_info;
            }
            NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL_ID)
                .setSmallIcon(smallIcon)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setAutoCancel(true)
                .setDefaults(NotificationCompat.DEFAULT_ALL);
            if (contentIntent != null) {
                b.setContentIntent(contentIntent);
            }
            nm.notify(notifId, b.build());
        } catch (Exception ignored) {
            // ignore notification error
        }
    }

    private SmsManager resolveSmsManager(Context ctx, String simSlot) {
        SmsManager defaultMgr = SmsManager.getDefault();
        if (simSlot == null || "default".equalsIgnoreCase(simSlot.trim())) return defaultMgr;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP_MR1) return defaultMgr;
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_PHONE_STATE)
                != PackageManager.PERMISSION_GRANTED) {
            return defaultMgr;
        }
        try {
            SubscriptionManager sm = (SubscriptionManager) ctx.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE);
            if (sm == null) return defaultMgr;
            List<SubscriptionInfo> list = sm.getActiveSubscriptionInfoList();
            if (list == null || list.isEmpty()) return defaultMgr;
            int wantedIndex = "sim2".equalsIgnoreCase(simSlot.trim()) ? 1 : 0;
            if (wantedIndex < list.size()) {
                int subId = list.get(wantedIndex).getSubscriptionId();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    return ctx.getSystemService(SmsManager.class).createForSubscriptionId(subId);
                }
                return SmsManager.getSmsManagerForSubscriptionId(subId);
            }
        } catch (Exception ignored) {
            // fallback
        }
        return defaultMgr;
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)) {
            JSONArray jobs = loadAllJobs(context);
            long now = System.currentTimeMillis();
            for (int i = 0; i < jobs.length(); i++) {
                JSONObject job = jobs.optJSONObject(i);
                if (job == null || !"pending".equals(job.optString("status", ""))) continue;
                String id = job.optString("id", "");
                long triggerAt = job.optLong("triggerAtMs", 0L);
                if (!id.isEmpty() && triggerAt > 0L) {
                    scheduleAlarm(context, id, Math.max(now + 5000L, triggerAt));
                }
            }
            return;
        }
        if (!ACTION_FIRE_SCHEDULED_MSG.equals(action)) return;
        String jobId = intent.getStringExtra(EXTRA_JOB_ID);
        if (jobId == null || jobId.isEmpty()) return;
        JSONObject job = findJob(context, jobId);
        if (job == null || !"pending".equals(job.optString("status", ""))) return;

        String channel = job.optString("channel", "sms");
        String phone = job.optString("phone", "").trim();
        String recipientName = job.optString("recipientName", phone);
        String message = job.optString("message", "").trim();
        String simSlot = job.optString("simSlot", "default");
        int notifId = 9000 + (requestCodeForId(jobId) % 50000);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }

        if ("whatsapp".equals(channel) || "whatsapp_business".equals(channel)) {
            String digits = phone.replaceAll("[^0-9]", "");
            StringBuilder waUriStr = new StringBuilder("whatsapp://send");
            boolean hasParam = false;
            if (!digits.isEmpty()) {
                waUriStr.append("?phone=").append(digits);
                hasParam = true;
            }
            if (!message.isEmpty()) {
                waUriStr.append(hasParam ? "&" : "?").append("text=").append(Uri.encode(message));
            }
            Intent waIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(waUriStr.toString()));
            waIntent.setPackage("whatsapp_business".equals(channel) ? "com.whatsapp.w4b" : "com.whatsapp");
            waIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            PendingIntent pi = PendingIntent.getActivity(context, notifId, waIntent, piFlags);
            postNotification(
                context,
                notifId,
                "حان موعد رسالة واتساب — " + recipientName,
                message.isEmpty() ? "اضغط لفتح محادثة واتساب مباشرة" : message,
                pi
            );
            try {
                job.put("status", "notified");
                job.put("completedAtMs", System.currentTimeMillis());
                saveOrUpdateJob(context, job);
            } catch (Exception ignored) {
            }
            return;
        }

        // SMS channel: send automatically in background when SEND_SMS is granted
        boolean canSend = ContextCompat.checkSelfPermission(context, Manifest.permission.SEND_SMS)
            == PackageManager.PERMISSION_GRANTED;
        if (canSend && !phone.isEmpty() && !message.isEmpty()) {
            try {
                SmsManager mgr = resolveSmsManager(context, simSlot);
                ArrayList<String> parts = mgr.divideMessage(message);
                if (parts != null && parts.size() > 1) {
                    mgr.sendMultipartTextMessage(phone, null, parts, null, null);
                } else {
                    mgr.sendTextMessage(phone, null, message, null, null);
                }
                job.put("status", "sent");
                job.put("completedAtMs", System.currentTimeMillis());
                saveOrUpdateJob(context, job);
                Intent openApp = new Intent(context, MainActivity.class);
                openApp.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                PendingIntent pi = PendingIntent.getActivity(context, notifId, openApp, piFlags);
                postNotification(
                    context,
                    notifId,
                    "تم إرسال SMS مجدولة إلى " + recipientName,
                    message,
                    pi
                );
                return;
            } catch (Exception ex) {
                try {
                    job.put("status", "failed");
                    job.put("error", ex.getMessage() != null ? ex.getMessage() : "sms_failed");
                    job.put("completedAtMs", System.currentTimeMillis());
                    saveOrUpdateJob(context, job);
                } catch (Exception ignored) {
                }
            }
        }

        // Fallback: open prefilled SMS via notification tap
        String digits = phone.replaceAll("[^0-9]", "");
        String target = (!digits.isEmpty() && phone.startsWith("+")) ? ("+" + digits) : digits;
        Intent smsIntent = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + Uri.encode(target)));
        if (!message.isEmpty()) smsIntent.putExtra("sms_body", message);
        smsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent pi = PendingIntent.getActivity(context, notifId, smsIntent, piFlags);
        postNotification(
            context,
            notifId,
            "موعد رسالة SMS — " + recipientName,
            message.isEmpty() ? "اضغط لفتح وإرسال الرسالة" : ("اضغط للإرسال: " + message),
            pi
        );
        try {
            if (!"failed".equals(job.optString("status", ""))) {
                job.put("status", "notified");
                job.put("completedAtMs", System.currentTimeMillis());
                saveOrUpdateJob(context, job);
            }
        } catch (Exception ignored) {
        }
    }
}
`;
}

function patchAndroidProject(workDir, spec, version, versionCode) {
  const manifestPath = path.join(workDir, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
  if (fs.existsSync(manifestPath)) {
    let xml = fs.readFileSync(manifestPath, 'utf8');
    const requiredPermissions = [
      '<uses-permission android:name="android.permission.INTERNET" />',
      '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />',
      '<uses-permission android:name="android.permission.CAMERA" />',
      '<uses-permission android:name="android.permission.SEND_SMS" />',
      '<uses-permission android:name="android.permission.READ_PHONE_STATE" />',
      '<uses-permission android:name="android.permission.READ_CONTACTS" />',
      '<uses-permission android:name="android.permission.CALL_PHONE" />',
      '<uses-permission android:name="android.permission.RECORD_AUDIO" />',
      '<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />',
      '<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />',
      '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
      '<uses-permission android:name="android.permission.VIBRATE" />',
      '<uses-permission android:name="android.permission.WAKE_LOCK" />',
      '<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />',
      '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="32" />',
      '<uses-permission android:name="android.permission.READ_MEDIA_IMAGES" />',
      '<uses-feature android:name="android.hardware.camera" android:required="false" />',
      '<uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />',
      '<uses-feature android:name="android.hardware.telephony" android:required="false" />',
      '<uses-feature android:name="android.hardware.microphone" android:required="false" />',
    ];
    const missing = requiredPermissions.filter((line) => {
      const m = line.match(/android:name="([^"]+)"/);
      return m ? !xml.includes(m[1]) : false;
    });
    if (missing.length > 0) {
      xml = xml.replace('<application', missing.join('\n    ') + '\n\n    <application');
    }
    if (!xml.includes('<queries>')) {
      const queriesBlock = `<queries>
        <package android:name="com.whatsapp" />
        <package android:name="com.whatsapp.w4b" />
        <package android:name="com.android.chrome" />
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="whatsapp" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="https" />
        </intent>
        <intent>
            <action android:name="android.intent.action.DIAL" />
            <data android:scheme="tel" />
        </intent>
        <intent>
            <action android:name="android.intent.action.CALL" />
            <data android:scheme="tel" />
        </intent>
        <intent>
            <action android:name="android.intent.action.SENDTO" />
            <data android:scheme="smsto" />
        </intent>
        <intent>
            <action android:name="android.speech.RecognitionService" />
        </intent>
        <intent>
            <action android:name="android.speech.action.RECOGNIZE_SPEECH" />
        </intent>
    </queries>`;
      xml = xml.replace('<application', `${queriesBlock}\n\n    <application`);
    }
    if (xml.includes('android:launchMode=')) {
      xml = xml.replace(/android:launchMode="[^"]*"/, 'android:launchMode="singleTask"');
    } else {
      xml = xml.replace('<activity', '<activity android:launchMode="singleTask"');
    }
    if (!xml.includes('android:alwaysRetainTaskState=')) {
      xml = xml.replace('<activity', '<activity android:alwaysRetainTaskState="true"');
    }
    if (!xml.includes('android:scheme="amh"')) {
      const authIntentFilter = `
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="amh" android:host="auth" />
            </intent-filter>`;
      xml = xml.replace('</activity>', `${authIntentFilter}\n        </activity>`);
    }
    if (!xml.includes('ScheduledMessageReceiver')) {
      const receiverXml = `
        <receiver
            android:name=".ScheduledMessageReceiver"
            android:enabled="true"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="com.amh.ACTION_FIRE_SCHEDULED_MSG" />
            </intent-filter>
        </receiver>`;
      xml = xml.replace('</application>', `${receiverXml}\n    </application>`);
    }
    fs.writeFileSync(manifestPath, xml, 'utf8');
  }

  const gradlePath = path.join(workDir, 'android', 'app', 'build.gradle');
  if (fs.existsSync(gradlePath)) {
    let gradle = fs.readFileSync(gradlePath, 'utf8');
    gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
    gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${version}"`);
    fs.writeFileSync(gradlePath, gradle, 'utf8');
  }

  const pkgRelPath = spec.appId.split('.');
  const pkgDirPath = path.join(workDir, 'android', 'app', 'src', 'main', 'java', ...pkgRelPath);
  const mainActivityPath = path.join(pkgDirPath, 'MainActivity.java');
  if (fs.existsSync(mainActivityPath)) {
    fs.writeFileSync(mainActivityPath, buildMainActivityJava(spec.appId, spec.isDebtCollector), 'utf8');
    fs.writeFileSync(
      path.join(pkgDirPath, 'ScheduledMessageReceiver.java'),
      buildScheduledMessageReceiverJava(spec.appId),
      'utf8'
    );
  }

  if (fs.existsSync(ICON_PATH)) {
    const resDir = path.join(workDir, 'android', 'app', 'src', 'main', 'res');
    if (fs.existsSync(resDir)) {
      for (const entry of fs.readdirSync(resDir, { withFileTypes: true })) {
        if (
          entry.isDirectory() &&
          entry.name.startsWith('mipmap-') &&
          !entry.name.includes('anydpi')
        ) {
          const mipDir = path.join(resDir, entry.name);
          fs.copyFileSync(ICON_PATH, path.join(mipDir, 'ic_launcher.png'));
          fs.copyFileSync(ICON_PATH, path.join(mipDir, 'ic_launcher_round.png'));
        }
      }

      // Adaptive icon with safe inset padding and #0B0D11 background to prevent cropping on Android 8-16
      const nodpiDir = path.join(resDir, 'drawable-nodpi');
      const drawableBaseDir = path.join(resDir, 'drawable');
      const anydpiDir = path.join(resDir, 'mipmap-anydpi-v26');
      fs.mkdirSync(nodpiDir, { recursive: true });
      fs.mkdirSync(drawableBaseDir, { recursive: true });
      fs.mkdirSync(anydpiDir, { recursive: true });
      fs.copyFileSync(ICON_PATH, path.join(nodpiDir, 'amh_launcher_fg_raw.png'));
      fs.writeFileSync(
        path.join(drawableBaseDir, 'amh_launcher_bg.xml'),
        `<?xml version="1.0" encoding="utf-8"?>\n<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">\n    <solid android:color="#0B0D11" />\n</shape>\n`,
        'utf8'
      );
      fs.writeFileSync(
        path.join(drawableBaseDir, 'amh_launcher_fg.xml'),
        `<?xml version="1.0" encoding="utf-8"?>\n<inset xmlns:android="http://schemas.android.com/apk/res/android"\n    android:drawable="@drawable/amh_launcher_fg_raw"\n    android:inset="18%" />\n`,
        'utf8'
      );
      const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@drawable/amh_launcher_bg" />\n    <foreground android:drawable="@drawable/amh_launcher_fg" />\n</adaptive-icon>\n`;
      fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveXml, 'utf8');
      fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveXml, 'utf8');
    }
  }

  // Add monochrome white bell icon required for Android 8–16 / Samsung One UI status bar notifications
  const drawableDir = path.join(workDir, 'android', 'app', 'src', 'main', 'res', 'drawable');
  fs.mkdirSync(drawableDir, { recursive: true });
  const statIconXml = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24"
    android:tint="#FFFFFF">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M12,22c1.1,0 2,-0.9 2,-2h-4c0,1.1 0.9,2 2,2zM18,16v-5c0,-3.07 -1.63,-5.64 -4.5,-6.32V4c0,-0.83 -0.67,-1.5 -1.5,-1.5s-1.5,0.67 -1.5,1.5v0.68C7.64,5.36 6,7.92 6,11v5l-2,2v1h16v-1l-2,-2z"/>
</vector>
`;
  fs.writeFileSync(path.join(drawableDir, 'ic_stat_amh.xml'), statIconXml, 'utf8');
}

function buildCapacitorApk(spec, version, versionCode) {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('dist/index.html not found! Run `npm run build` before building APKs.');
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `${spec.slug}-`));
  try {
    console.log(`[APK] Preparing Capacitor workspace for ${spec.outputFilename} (${spec.appId})...`);
    const pkgJson = {
      name: spec.slug,
      version,
      private: true,
      dependencies: {
        '@capacitor/android': '^6.2.0',
        '@capacitor/core': '^6.2.0',
      },
      devDependencies: {
        '@capacitor/cli': '^6.2.0',
      },
    };
    const capConfig = {
      appId: spec.appId,
      appName: spec.appName,
      webDir: 'www',
      server: {
        androidScheme: 'https',
        hostname: 'localhost',
        cleartext: false,
        allowNavigation: [
          '*.google.com',
          '*.firebaseapp.com',
          '*.googleapis.com',
          '*.gstatic.com',
          'wa.me',
          'api.whatsapp.com',
        ],
      },
      android: {
        allowMixedContent: false,
        captureInput: true,
        webContentsDebuggingEnabled: false,
      },
    };

    fs.writeFileSync(path.join(workDir, 'package.json'), JSON.stringify(pkgJson, null, 2));
    fs.writeFileSync(path.join(workDir, 'capacitor.config.json'), JSON.stringify(capConfig, null, 2));
    copyDirClean(DIST_DIR, path.join(workDir, 'www'), {
      injectDebtCollectorBoot: spec.isDebtCollector,
    });

    execSync('npm install --legacy-peer-deps --no-audit --no-fund', { cwd: workDir, stdio: 'inherit' });
    execSync('npx cap add android', { cwd: workDir, stdio: 'inherit' });
    patchAndroidProject(workDir, spec, version, versionCode);
    execSync('npx cap sync android', { cwd: workDir, stdio: 'inherit' });

    const androidDir = path.join(workDir, 'android');
    const sdkDir = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
    if (sdkDir && fs.existsSync(sdkDir) && !fs.existsSync(path.join(androidDir, 'local.properties'))) {
      const escapedSdk = sdkDir.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
      fs.writeFileSync(path.join(androidDir, 'local.properties'), `sdk.dir=${escapedSdk}\n`, 'utf8');
    }
    const gradlewPath = path.join(androidDir, 'gradlew');
    if (fs.existsSync(gradlewPath)) {
      fs.chmodSync(gradlewPath, 0o755);
    }

    const ksPathEnv = (process.env.AMH_ANDROID_KEYSTORE_PATH || '').trim();
    const ksB64 = (process.env.AMH_ANDROID_KEYSTORE_BASE64 || '').trim();
    const ksPass = (process.env.AMH_ANDROID_KEYSTORE_PASSWORD || '').trim();
    const ksAlias = (process.env.AMH_ANDROID_KEY_ALIAS || '').trim();
    const hasKeystoreSource = Boolean((ksPathEnv && fs.existsSync(ksPathEnv)) || ksB64);
    const hasReleaseSigning = Boolean(hasKeystoreSource && ksPass && ksAlias);

    let tempKeystorePath = '';
    let builtApk = '';
    try {
      if (hasReleaseSigning) {
        tempKeystorePath = path.join(androidDir, 'app', 'amh-release.keystore');
        if (ksPathEnv && fs.existsSync(ksPathEnv)) {
          fs.copyFileSync(ksPathEnv, tempKeystorePath);
        } else {
          fs.writeFileSync(tempKeystorePath, Buffer.from(ksB64, 'base64'));
        }
        const appGradlePath = path.join(androidDir, 'app', 'build.gradle');
        let appGradle = fs.readFileSync(appGradlePath, 'utf8');
        const gradleWithoutComments = appGradle
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/\/\/.*$/gm, '');
        if (!/^\s*signingConfigs\s*\{/m.test(gradleWithoutComments)) {
          if (!/buildTypes\s*\{/.test(gradleWithoutComments)) {
            throw new Error('Could not locate buildTypes block in android/app/build.gradle for release signing injection.');
          }
          const signingBlock = `
    signingConfigs {
        release {
            storeFile file("amh-release.keystore")
            storePassword System.getenv("AMH_ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("AMH_ANDROID_KEY_ALIAS")
            keyPassword (System.getenv("AMH_ANDROID_KEY_PASSWORD") ?: System.getenv("AMH_ANDROID_KEYSTORE_PASSWORD"))
        }
    }
`;
          appGradle = appGradle.replace(/buildTypes\s*\{/, `${signingBlock}\n    buildTypes {`);
        }
        if (!appGradle.includes('signingConfig signingConfigs.release')) {
          const patched = appGradle.replace(
            /(buildTypes\s*\{[\s\S]*?release\s*\{)/,
            '$1\n            signingConfig signingConfigs.release'
          );
          if (patched === appGradle) {
            throw new Error('Failed to inject signingConfig signingConfigs.release into buildTypes.release in android/app/build.gradle.');
          }
          appGradle = patched;
        }
        fs.writeFileSync(appGradlePath, appGradle, 'utf8');
        console.log(`[APK] Building stably-signed RELEASE APK for ${spec.outputFilename}...`);
        const gradleCmd =
          process.platform === 'win32'
            ? 'gradlew.bat assembleRelease --no-daemon --stacktrace'
            : './gradlew assembleRelease --no-daemon --stacktrace';
        execSync(gradleCmd, { cwd: androidDir, stdio: 'inherit' });
        builtApk = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
      } else {
        const requireReleaseSigning = process.env.AMH_REQUIRE_RELEASE_SIGNING === '1';
        if (requireReleaseSigning) {
          throw new Error(
            '[APK SIGNING BLOCKED] AMH_REQUIRE_RELEASE_SIGNING=1 requires AMH_ANDROID_KEYSTORE_BASE64 / AMH_ANDROID_KEYSTORE_PASSWORD / AMH_ANDROID_KEY_ALIAS to be configured.'
          );
        }
        console.warn(
          '::warning::AMH_ANDROID_KEYSTORE_BASE64 / AMH_ANDROID_KEYSTORE_PASSWORD / AMH_ANDROID_KEY_ALIAS are not set — building debug-signed APK so release succeeds. Add the 4 GitHub secrets for permanent seamless in-place updates.'
        );
        console.warn(
          '[APK WARNING] AMH_ANDROID_KEYSTORE_BASE64 / AMH_ANDROID_KEYSTORE_PASSWORD / AMH_ANDROID_KEY_ALIAS are not set.\n' +
            '              Falling back to DEBUG signing. Note: debug keys change per CI run and force uninstall/data wipe on update.\n' +
            '              To enable seamless in-place updates (ZERO data loss), add these 4 GitHub Repository Secrets:\n' +
            '              - AMH_ANDROID_KEYSTORE_BASE64 (base64 of your .jks/.keystore file)\n' +
            '              - AMH_ANDROID_KEYSTORE_PASSWORD\n' +
            '              - AMH_ANDROID_KEY_ALIAS\n' +
            '              - AMH_ANDROID_KEY_PASSWORD'
        );
        const gradleCmd =
          process.platform === 'win32'
            ? 'gradlew.bat assembleDebug --no-daemon --stacktrace'
            : './gradlew assembleDebug --no-daemon --stacktrace';
        execSync(gradleCmd, { cwd: androidDir, stdio: 'inherit' });
        builtApk = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
      }
    } finally {
      if (tempKeystorePath && fs.existsSync(tempKeystorePath)) {
        fs.rmSync(tempKeystorePath, { force: true });
      }
    }

    if (!fs.existsSync(builtApk)) {
      throw new Error(`Compiled APK missing at ${builtApk}`);
    }

    fs.mkdirSync(PUBLIC_DOWNLOADS, { recursive: true });
    fs.mkdirSync(DIST_DOWNLOADS, { recursive: true });
    fs.copyFileSync(builtApk, path.join(PUBLIC_DOWNLOADS, spec.outputFilename));
    fs.copyFileSync(builtApk, path.join(DIST_DOWNLOADS, spec.outputFilename));
    console.log(`[APK] Built ${spec.outputFilename} successfully!`);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function main() {
  const specs = [
    {
      slug: 'amh-accounting-android',
      appId: 'com.amh.accounting',
      appName: 'AMH للمحاسبة',
      outputFilename: 'AMH-Accounting.apk',
      isDebtCollector: false,
    },
    {
      slug: 'amh-debt-collector-android',
      appId: 'com.amh.debtcollector',
      appName: 'تطبيق تحصيل الديون فقط',
      outputFilename: 'AMH-Debt-Collector.apk',
      isDebtCollector: true,
    },
  ];

  const version = readAppVersion();
  const versionCode = computeAndroidVersionCode(version);

  const missingOrInvalid = [];
  for (const spec of specs) {
    const publicPath = path.join(PUBLIC_DOWNLOADS, spec.outputFilename);
    const valid = !FORCE_REBUILD && (await isValidApkFile(publicPath, version));
    if (!valid) {
      missingOrInvalid.push(spec);
    } else if (fs.existsSync(DIST_DIR)) {
      fs.mkdirSync(DIST_DOWNLOADS, { recursive: true });
      fs.copyFileSync(publicPath, path.join(DIST_DOWNLOADS, spec.outputFilename));
    }
  }

  if (CHECK_ONLY) {
    console.log(
      missingOrInvalid.length === 0
        ? 'AMH_APKS_OK=true'
        : `AMH_APKS_OK=false missing=${missingOrInvalid.map((s) => s.outputFilename).join(',')}`
    );
    process.exit(missingOrInvalid.length === 0 ? 0 : 1);
  }

  if (missingOrInvalid.length === 0) {
    console.log('✅ Verified existing signed APKs in public/downloads/ (AMH-Accounting.apk & AMH-Debt-Collector.apk).');
    return;
  }

  for (const spec of missingOrInvalid) {
    buildCapacitorApk(spec, version, versionCode);
  }

  console.log('✅ All Android APKs ready in public/downloads/ & dist/downloads/.');
}

main().catch((err) => {
  console.error('❌ Android APK preparation failed:', err);
  process.exit(1);
});
