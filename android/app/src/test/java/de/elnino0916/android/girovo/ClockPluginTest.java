package de.elnino0916.android.girovo;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import org.junit.Test;

/** The phone's reading of a time server's reply: the same cases as src-tauri/src/clock.rs. */
public class ClockPluginTest {
    private static final double SENT = 1_798_500_000_000.0;

    /** A server's reply to `request`, with its clock `ahead` ms ahead; 20 ms each way, 1 ms at the server. */
    private static byte[] reply(byte[] request, double ahead) {
        byte[] t2 = ClockPlugin.request(SENT + ahead + 20);
        byte[] t3 = ClockPlugin.request(SENT + ahead + 21);
        byte[] r = new byte[48];
        r[0] = 0x24;
        r[1] = 1;
        System.arraycopy(request, 40, r, 24, 8);
        System.arraycopy(t2, 40, r, 32, 8);
        System.arraycopy(t3, 40, r, 40, 8);
        return r;
    }

    @Test
    public void aClockThatIsBehindGetsAPositiveOffset() {
        byte[] request = ClockPlugin.request(SENT);
        Double off = ClockPlugin.offsetMs(reply(request, 90_000), 48, request, SENT, SENT + 41);
        assertNotNull(off);
        assertEquals(90_000.0, off, 1.0);
    }

    @Test
    public void aReplyToAnotherRequestOrWithoutATimeIsRefused() {
        byte[] request = ClockPlugin.request(SENT);
        byte[] good = reply(request, 0);
        assertNotNull(ClockPlugin.offsetMs(good, 48, request, SENT, SENT));
        assertNull(ClockPlugin.offsetMs(reply(ClockPlugin.request(SENT + 1), 0), 48, request, SENT, SENT));
        byte[] unsynced = good.clone();
        unsynced[0] = (byte) 0xe4;
        assertNull(ClockPlugin.offsetMs(unsynced, 48, request, SENT, SENT));
        byte[] kiss = good.clone();
        kiss[1] = 0;
        assertNull(ClockPlugin.offsetMs(kiss, 48, request, SENT, SENT));
        byte[] client = good.clone();
        client[0] = 0x23;
        assertNull(ClockPlugin.offsetMs(client, 48, request, SENT, SENT));
        assertNull(ClockPlugin.offsetMs(good, 40, request, SENT, SENT));
    }
}
