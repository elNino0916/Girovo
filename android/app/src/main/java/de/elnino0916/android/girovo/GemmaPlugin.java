package de.elnino0916.android.girovo;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Build;
import android.os.StatFs;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.ai.edge.litertlm.Backend;
import com.google.ai.edge.litertlm.Content;
import com.google.ai.edge.litertlm.Contents;
import com.google.ai.edge.litertlm.Conversation;
import com.google.ai.edge.litertlm.ConversationConfig;
import com.google.ai.edge.litertlm.Engine;
import com.google.ai.edge.litertlm.EngineConfig;
import com.google.ai.edge.litertlm.Message;
import com.google.ai.edge.litertlm.SamplerConfig;
import com.google.ai.edge.litertlm.ThinkingConfig;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * Girovo AI's own model on the phone: Gemma 4 E2B, downloaded once into the
 * app's storage and run on the phone with LiteRT-LM (Apache 2.0, no Google
 * Play services). For phones AICore gives no Gemini Nano 4, and for the
 * F-Droid build, which has no AICore (mobile/bridges/gemma.ts picks between
 * the two). Only the download leaves the phone; prompts never do.
 *
 * Its state has the desktop shell's shape (src-tauri/src/gemma.rs,
 * types/electron-window.d.ts GirovoGemmaState), with `error` as a code the
 * page puts into words: space, network, broken, start.
 *
 * The file is pinned by revision and SHA-256. A download that stops (Abbrechen,
 * no network, the app closed) keeps what came in a .part file and goes on from
 * there; it runs only while Girovo is open. The model is loaded for the first
 * prompt and dropped after five minutes without one: it holds well over a
 * gigabyte of memory.
 */
@CapacitorPlugin(name = "GirovoGemma")
public class GemmaPlugin extends Plugin {

    private static final String TAG = "GirovoGemma";

    private static final String REVISION = "0cf3bf1bda4b23e529296ca85ea8ba97807e027c";
    private static final String FILE = "gemma-4-E2B-it.litertlm";
    private static final String URL_OF_MODEL =
        "https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/" + REVISION + "/" + FILE;
    private static final long SIZE = 2_588_147_712L;
    private static final String SHA256 = "181938105e0eefd105961417e8da75903eacda102c4fce9ce90f50b97139a63c";

    /** Room left on the phone after the download. */
    private static final long SPARE = 300L * 1024 * 1024;
    /** Phones sold as "6 GB" report a little less; below that the model would push everything else out. */
    private static final long MIN_RAM = 5_300_000_000L;
    private static final long IDLE_MS = 5 * 60 * 1000;
    /** On the phone's processor alone a plan can take a while; an answer that takes longer is stopped. */
    private static final long ANSWER_MS = 120 * 1000;
    private static final long TELL_EVERY_MS = 250;

    /** A debug build with this file in its files folder plays a phone that can run the model, with a download of a few seconds and no answers. */
    private static final String FAKE_FLAG = "gemma-fake";

    /** One for the app, not for each plugin: a page built anew never downloads beside the download before it. */
    private static final ExecutorService loader = Executors.newSingleThreadExecutor();
    private final ExecutorService runner = Executors.newSingleThreadExecutor();
    private final ScheduledExecutorService clock = Executors.newSingleThreadScheduledExecutor();
    /** Closing a connection may touch the network: never on the page's thread. */
    private final ExecutorService side = Executors.newSingleThreadExecutor();

    private final Object lock = new Object();
    private boolean downloading;
    /** Raised to stop the download under way; `removing` also deletes what came. */
    private boolean stop;
    /** Löschen under way (until its files are gone): no download starts meanwhile, it would write into what is being deleted. */
    private boolean removing;
    private long received;
    private String error;
    private boolean unavailable;
    private boolean starting;
    private boolean fakeReady;
    /** The download's connection, to end a read that waits when it is stopped. */
    private volatile HttpURLConnection pulling;

    /** The runner's alone. */
    private Engine engine;
    private ScheduledFuture<?> idle;
    /** When the last prompt ended. */
    private long used;

    /** Whether a write failed for want of room: ENOSPC anywhere in the causes. */
    private static boolean outOfSpace(Throwable e) {
        for (Throwable c = e; c != null; c = c.getCause()) {
            if (c instanceof android.system.ErrnoException
                    && ((android.system.ErrnoException) c).errno == android.system.OsConstants.ENOSPC) return true;
            String m = c.getMessage();
            if (m != null && (m.contains("ENOSPC") || m.contains("No space left"))) return true;
        }
        return false;
    }

    private File dir() {
        return new File(getContext().getNoBackupFilesDir(), "gemma");
    }

    private File model() {
        return new File(dir(), FILE);
    }

    private File part() {
        return new File(dir(), FILE + ".part");
    }

    private boolean fake() {
        return BuildConfig.DEBUG && new File(getContext().getFilesDir(), FAKE_FLAG).exists();
    }

    /** A 64-bit phone LiteRT-LM has a library for, with memory to hold the model. */
    private boolean supported() {
        if (fake()) return true;
        boolean abi = false;
        for (String a : Build.SUPPORTED_64_BIT_ABIS) abi |= a.equals("arm64-v8a") || a.equals("x86_64");
        if (!abi) return false;
        ActivityManager am = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
        am.getMemoryInfo(info);
        return info.totalMem >= MIN_RAM;
    }

    private boolean ready() {
        return fake() ? fakeReady : model().length() == SIZE;
    }

    private JSObject stateNow() {
        JSObject s = new JSObject();
        synchronized (lock) {
            boolean here = ready();
            long kept = downloading || here ? 0 : part().length();
            s.put("state", here ? "ready" : downloading ? "downloading" : error != null ? "error" : "absent");
            if (downloading) s.put("phase", "model");
            s.put("received", downloading ? received : 0);
            s.put("total", SIZE);
            if (error != null) s.put("error", error);
            s.put("partial", kept);
            s.put("unavailable", unavailable);
            s.put("gpu", false);
            s.put("warm", engine != null);
            s.put("starting", starting);
            s.put("supported", supported());
        }
        return s;
    }

    private void tell() {
        notifyListeners("state", stateNow());
    }

    @PluginMethod
    public void state(PluginCall call) {
        call.resolve(stateNow());
    }

    @PluginMethod
    public void download(PluginCall call) {
        boolean start;
        synchronized (lock) {
            start = supported() && !downloading && !removing && !ready();
            if (start) {
                downloading = true;
                stop = false;
                error = null;
                received = part().length();
            }
        }
        if (start) loader.execute(fake() ? this::fakeFetch : this::fetch);
        call.resolve(stateNow());
    }

    /** Stops the download under way, a read that waits for the network included. */
    private void stopDownload() {
        synchronized (lock) {
            if (downloading) stop = true;
        }
        HttpURLConnection http = pulling;
        if (http != null) side.execute(http::disconnect);
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        stopDownload();
        // The loader sees it within one read; the page hears the new state from it.
        loader.execute(() -> call.resolve(stateNow()));
    }

    @PluginMethod
    public void remove(PluginCall call) {
        synchronized (lock) {
            removing = true;
        }
        stopDownload();
        loader.execute(() -> {
            try {
                runner.execute(() -> {
                    unload();
                    deleteQuietly(model());
                    deleteQuietly(part());
                    File[] rest = dir().listFiles();
                    if (rest != null) for (File f : rest) deleteQuietly(f);
                    synchronized (lock) {
                        error = null;
                        unavailable = false;
                        fakeReady = false;
                        removing = false;
                    }
                    JSObject s = stateNow();
                    notifyListeners("state", s);
                    call.resolve(s);
                });
            } catch (RejectedExecutionException gone) {
                // The page went away meanwhile (handleOnDestroy): nothing left to answer, and no crash on the shared loader.
                synchronized (lock) {
                    removing = false;
                }
            }
        });
    }

    /** { system, user, maxTokens } → { text: answer | null }, one at a time. */
    @PluginMethod
    public void prompt(PluginCall call) {
        String system = call.getString("system", "");
        String user = call.getString("user", "");
        int maxTokens = Math.max(8, Math.min(1024, call.getInt("maxTokens", 160)));
        runner.execute(() -> {
            String answer = null;
            try {
                answer = fake() ? null : ask(system, user, maxTokens);
            } catch (Throwable e) {
                Log.w(TAG, "prompt: " + e);
            }
            JSObject out = new JSObject();
            out.put("text", answer == null || answer.trim().isEmpty() ? JSONObject.NULL : answer.trim());
            call.resolve(out);
        });
    }

    // ------------------------------------------------------------------
    // The model, on the runner.

    private String ask(String system, String user, int maxTokens) {
        Engine e = loaded();
        if (e == null) return null;
        if (idle != null) idle.cancel(false);
        Conversation c = null;
        ScheduledFuture<?> limit = null;
        try {
            Conversation open = e.createConversation(new ConversationConfig(
                Contents.Companion.of(system),
                Collections.emptyList(),
                Collections.emptyList(),
                // The one likeliest token each time: the same question gets the same answer.
                new SamplerConfig(1, 1.0, 0.0, 0)));
            c = open;
            // An answer that does not end is stopped; the page then says it its own way.
            limit = clock.schedule(open::cancelProcess, ANSWER_MS, TimeUnit.MILLISECONDS);
            Message m = c.sendMessage(user, Collections.emptyMap(), null, null, null, maxTokens, new ThinkingConfig(false));
            StringBuilder text = new StringBuilder();
            for (Content part : m.getContents().getContents()) {
                if (part instanceof Content.Text) text.append(((Content.Text) part).getText());
            }
            return text.toString();
        } finally {
            if (limit != null) limit.cancel(false);
            try {
                if (c != null) c.close();
            } catch (Throwable closing) {
                Log.w(TAG, "close: " + closing);
            }
            used = System.currentTimeMillis();
            idle = clock.schedule(() -> {
                try {
                    runner.execute(this::unloadIdle);
                } catch (RejectedExecutionException gone) {
                    // Shut down with the page: the engine went with it.
                }
            }, IDLE_MS, TimeUnit.MILLISECONDS);
        }
    }

    /** The engine, started for the first prompt; null when the model is not here or would not start in this run. */
    private Engine loaded() {
        if (engine != null) return engine;
        synchronized (lock) {
            if (unavailable || !ready() || !supported()) return null;
            starting = true;
        }
        tell();
        Engine e = null;
        try {
            e = new Engine(new EngineConfig(model().getPath(), new Backend.CPU()));
            e.initialize();
            engine = e;
        } catch (Throwable failed) {
            Log.w(TAG, "start: " + failed);
            if (e != null) {
                try {
                    e.close();
                } catch (Throwable ignored) {
                    // Nothing was loaded.
                }
            }
            synchronized (lock) {
                unavailable = true;
                error = "start";
            }
        }
        synchronized (lock) {
            starting = false;
        }
        tell();
        return engine;
    }

    private void unloadIdle() {
        // A prompt since this was set has its own timer.
        if (System.currentTimeMillis() - used < IDLE_MS) return;
        unload();
        tell();
    }

    private void unload() {
        if (idle != null) idle.cancel(false);
        idle = null;
        if (engine == null) return;
        try {
            engine.close();
        } catch (Throwable e) {
            Log.w(TAG, "unload: " + e);
        }
        engine = null;
    }

    // ------------------------------------------------------------------
    // The download, on the loader.

    private void fetch() {
        String failed = null;
        try {
            File dir = dir();
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no folder");
            File part = part();
            long have = part.length();
            if (have > SIZE) {
                deleteQuietly(part);
                have = 0;
            }
            if (new StatFs(dir.getPath()).getAvailableBytes() < SIZE - have + SPARE) {
                failed = "space";
            } else {
                if (have < SIZE) have = pull(part, have);
                if (have == SIZE) {
                    if (!SHA256.equals(sha256(part)) || !part.renameTo(model())) {
                        deleteQuietly(part);
                        failed = "broken";
                    }
                } else {
                    // The server ended early: what came stays for the next try.
                    failed = "network";
                }
            }
        } catch (IOException e) {
            Log.w(TAG, "download: " + e);
            // The disk filled up during the 2.6 GB: room, not the network. What came stays for "Weiter laden".
            failed = outOfSpace(e) ? "space" : "network";
        } catch (Throwable e) {
            Log.w(TAG, "download: " + e);
            deleteQuietly(part());
            failed = "broken";
        }
        synchronized (lock) {
            downloading = false;
            // Abbrechen is no error: what came stays for "Weiter laden".
            error = stop ? null : failed;
            stop = false;
        }
        tell();
    }

    /** Appends to `part` from byte `from`; the bytes it then holds. Stops early at `stop`. */
    private long pull(File part, long from) throws IOException {
        HttpURLConnection http = (HttpURLConnection) new URL(URL_OF_MODEL).openConnection();
        http.setConnectTimeout(20_000);
        http.setReadTimeout(30_000);
        http.setInstanceFollowRedirects(true);
        if (from > 0) http.setRequestProperty("Range", "bytes=" + from + "-");
        pulling = http;
        try {
            int code = http.getResponseCode();
            // A server that ignores the range sends everything again.
            boolean append = code == HttpURLConnection.HTTP_PARTIAL;
            if (code != HttpURLConnection.HTTP_OK && !append) throw new IOException("HTTP " + code);
            long have = append ? from : 0;
            long told = 0;
            byte[] buffer = new byte[1 << 16];
            try (InputStream in = http.getInputStream(); FileOutputStream out = new FileOutputStream(part, append)) {
                int n;
                while ((n = in.read(buffer)) > 0) {
                    out.write(buffer, 0, n);
                    have += n;
                    boolean stopped;
                    synchronized (lock) {
                        received = have;
                        stopped = stop;
                    }
                    if (stopped) break;
                    long now = System.currentTimeMillis();
                    if (now - told >= TELL_EVERY_MS) {
                        told = now;
                        tell();
                    }
                    if (have > SIZE) throw new IOException("longer than the model");
                }
            }
            return have;
        } finally {
            pulling = null;
            http.disconnect();
        }
    }

    private static String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] buffer = new byte[1 << 16];
        try (InputStream in = new FileInputStream(file)) {
            int n;
            while ((n = in.read(buffer)) > 0) digest.update(buffer, 0, n);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : digest.digest()) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    /** The debug stand-in's download: a few seconds, no network. */
    private void fakeFetch() {
        long have;
        synchronized (lock) {
            have = received;
        }
        boolean stopped = false;
        while (have < SIZE && !stopped) {
            try {
                Thread.sleep(TELL_EVERY_MS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
            have = Math.min(SIZE, have + SIZE / 16);
            synchronized (lock) {
                received = have;
                stopped = stop;
            }
            tell();
        }
        synchronized (lock) {
            downloading = false;
            fakeReady = have >= SIZE && !stop;
            stop = false;
        }
        tell();
    }

    private static void deleteQuietly(File f) {
        if (f.exists() && !f.delete()) Log.w(TAG, "could not delete " + f.getName());
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (lock) {
            stop = true;
        }
        runner.execute(this::unload);
        for (ExecutorService e : Arrays.asList(runner, clock, side)) e.shutdown();
    }
}
