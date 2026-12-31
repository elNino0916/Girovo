package de.elnino0916.android.girovo;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * The time, asked of the PTB's time servers (lib/clock.ts): the phone's twin
 * of the desktop's src-tauri/src/clock.rs, with the same rules.
 *
 * {@code samples} asks ptbtime1.ptb.de to ptbtime4.ptb.de at once (SNTP, one
 * 48-byte packet each way over UDP port 123) and answers with how far the
 * phone's clock is off by each that replied, in milliseconds: positive when
 * the phone is behind. The page wants two that agree. The packet holds
 * nothing but the moment it was sent.
 *
 * Kept for an hour, so the page and its server ask the servers once. A reply
 * must repeat the moment its request was sent; NTP carries no signature.
 */
@CapacitorPlugin(name = "GirovoClock")
public class ClockPlugin extends Plugin {
    private static final String[] SERVERS = {"ptbtime1.ptb.de", "ptbtime2.ptb.de", "ptbtime3.ptb.de", "ptbtime4.ptb.de"};
    private static final int PORT = 123;
    private static final int WAIT_MS = 2_000;
    private static final long KEEP_MS = 60L * 60 * 1000;
    /** Seconds from 1900 (NTP's start) to 1970 (Unix's). */
    private static final long NTP_UNIX = 2_208_988_800L;
    private static final double FRACTION = 4_294_967_296.0;

    private final ExecutorService workers = Executors.newFixedThreadPool(SERVERS.length + 1);
    private final Object lock = new Object();
    private double[] kept;
    private long keptAt;

    @PluginMethod
    public void samples(PluginCall call) {
        workers.execute(() -> {
            JSArray list = new JSArray();
            try {
                for (double ms : ask()) list.put(ms);
            } catch (Exception ignored) {
                // No answer: the page keeps the phone's clock.
            }
            JSObject out = new JSObject();
            out.put("samples", list);
            call.resolve(out);
        });
    }

    /** One caller at a time: the page's server, asking beside the page, waits and gets the same answer. */
    private double[] ask() throws Exception {
        synchronized (lock) {
            return askLocked();
        }
    }

    private double[] askLocked() throws Exception {
        // elapsedRealtime: a clock that is set while Girovo runs must not keep an old answer alive.
        if (kept != null && android.os.SystemClock.elapsedRealtime() - keptAt < KEEP_MS) return kept;
        List<Future<Double>> asked = new ArrayList<>();
        for (String host : SERVERS) asked.add(workers.submit(() -> one(host)));
        double[] found = new double[SERVERS.length];
        int n = 0;
        for (Future<Double> f : asked) {
            try {
                Double ms = f.get(WAIT_MS + 1_000, TimeUnit.MILLISECONDS);
                if (ms != null) found[n++] = ms;
            } catch (Exception e) {
                f.cancel(true);
            }
        }
        double[] samples = Arrays.copyOf(found, n);
        // One answer decides nothing: not kept, so the next call asks again.
        if (n >= 2) {
            kept = samples;
            keptAt = android.os.SystemClock.elapsedRealtime();
        }
        return samples;
    }

    /** One server's answer, or null. */
    private static Double one(String host) {
        try (DatagramSocket socket = new DatagramSocket()) {
            socket.setSoTimeout(WAIT_MS);
            InetAddress address = InetAddress.getByName(host);
            double sent = System.currentTimeMillis();
            byte[] request = request(sent);
            socket.send(new DatagramPacket(request, request.length, address, PORT));
            byte[] buffer = new byte[96];
            DatagramPacket reply = new DatagramPacket(buffer, buffer.length);
            socket.receive(reply);
            double received = System.currentTimeMillis();
            if (!reply.getAddress().equals(address) || reply.getPort() != PORT) return null;
            return offsetMs(buffer, reply.getLength(), request, sent, received);
        } catch (Exception e) {
            return null;
        }
    }

    /** A client's packet (version 4, mode 3) that names the moment it is sent. */
    static byte[] request(double sentMs) {
        byte[] p = new byte[48];
        p[0] = 0x23;
        long secs = ((long) Math.floor(sentMs / 1000.0) + NTP_UNIX) & 0xffffffffL;
        long frac = (long) ((sentMs / 1000.0 - Math.floor(sentMs / 1000.0)) * FRACTION) & 0xffffffffL;
        put(p, 40, secs);
        put(p, 44, frac);
        return p;
    }

    /**
     * How far the clock is off by one reply: ((T2 - T1) + (T3 - T4)) / 2. Null for a reply that is
     * not a server's answer to this very request, or that says the server has no time to give.
     */
    static Double offsetMs(byte[] reply, int length, byte[] request, double sentMs, double receivedMs) {
        if (length < 48) return null;
        int leap = (reply[0] & 0xff) >> 6;
        int mode = reply[0] & 0x07;
        int stratum = reply[1] & 0xff;
        if (mode != 4 || leap == 3 || stratum == 0 || stratum > 15) return null;
        boolean none = true;
        for (int i = 0; i < 8; i++) if (reply[24 + i] != request[40 + i]) return null;
        for (int i = 32; i < 48; i++) if (reply[i] != 0) none = false;
        if (none) return null;
        double t2 = fromNtp(reply, 32);
        double t3 = fromNtp(reply, 40);
        return ((t2 - sentMs) + (t3 - receivedMs)) / 2.0;
    }

    private static void put(byte[] p, int at, long value) {
        p[at] = (byte) (value >>> 24);
        p[at + 1] = (byte) (value >>> 16);
        p[at + 2] = (byte) (value >>> 8);
        p[at + 3] = (byte) value;
    }

    private static long word(byte[] p, int at) {
        return ((p[at] & 0xffL) << 24) | ((p[at + 1] & 0xffL) << 16) | ((p[at + 2] & 0xffL) << 8) | (p[at + 3] & 0xffL);
    }

    /** An NTP timestamp as Unix milliseconds. Seconds below 2^31 belong to the era after 2036: good until 2104. */
    private static double fromNtp(byte[] p, int at) {
        long secs = word(p, at);
        if (secs < 0x80000000L) secs += 0x100000000L;
        return (secs - NTP_UNIX) * 1000.0 + word(p, at + 4) / FRACTION * 1000.0;
    }
}
