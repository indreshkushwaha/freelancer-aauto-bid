import { launchBrowser, closeBrowser } from './browser.js';

/**
 * Script to capture and log WebSocket traffic using Playwright.
 */
async function main() {
    console.log('Starting Playwright...');
    // Launch the browser using the shared config (which handles cookies and persistent context)
    const context = await launchBrowser();
    
    // Create a fresh tab specifically for intercepted listening. 
    // This avoids random Firefox Playwright crashes from reloading an existing heavily-framed page.
    const page = await context.newPage();

    console.log('Setting up WebSocket interceptors...');

    // Requirement 1: Detect when a WebSocket connection is established
    page.on('websocket', (ws) => {
        // Requirement 4: Print the WebSocket URL
        const wsUrl = ws.url();
        console.log(`\n[WebSocket] 🟢 Connection established: ${wsUrl}`);

        // Requirement 5: Handle multiple WebSocket connections and filter specific ones
        // You can define url matches/regex depending on what you're looking for.
        // E.g., 'messages', 'notifications', 'pusher', etc.
        const shouldLogTraffic = wsUrl.includes('realtime') || 
                               wsUrl.includes('ws') || 
                               wsUrl.includes('pusher');
                               
        if (!shouldLogTraffic) {
             console.log(`[WebSocket] ⚪ Filter applied. Ignoring traffic for: ${wsUrl}`);
             return; // Ignore logging frames for this connection
        }
        
        console.log(`[WebSocket] 🔵 Actively tracing traffic for: ${wsUrl}`);

        // Only log incoming frames that have a body.type (real project/notification events)
        ws.on('framereceived', (frame) => {
            if (typeof frame.payload !== 'string') return;
            const text = frame.payload.trim();

            // Skip SockJS control frames silently (open, heartbeat, close)
            if (text === 'o' || text === 'h' || text === 'c') return;

            // SockJS data frame: a["<escaped-json-string>"]
            // Step 1: strip the leading 'a' → parse outer array → get the inner JSON string
            // Step 2: parse the inner JSON string → get the notification object
            if (text.startsWith('a[')) {
                try {
                    const outerArr = JSON.parse(text.slice(1)) as string[]; // e.g. ["{"channel":...}"]
                    const msg = JSON.parse(outerArr[0]) as { channel?: string; body?: { type?: string } };

                    // Only print if body.type is present (filters out auth/onlineoffline/heartbeat noise)
                    if (msg?.body?.type === "projectSearchActive") {
                        console.log(`[SERVER ➡️ CLIENT] (${wsUrl}):\n${JSON.stringify(msg, null, 2)}`);
                    }
                } catch {
                    // malformed frame — skip silently
                }
            }
        });


        // Requirement 3: Log all outgoing (client -> server) messages
        ws.on('framesent', (frame) => {
            const payload = frame.payload;
            if (typeof payload === 'string') {
                console.log(`[CLIENT ➡️ SERVER] (${wsUrl}):\n  ${payload}`);
            } else {
                console.log(`[CLIENT ➡️ SERVER] (${wsUrl}):\n  [Binary Data] ${payload.byteLength} bytes`);
            }
        });

        // Log when connection closes
        ws.on('close', () => {
            console.log(`[WebSocket] 🔴 Connection closed: ${wsUrl}`);
        });
        
        // Log potential socket errors
        ws.on('socketerror', (err) => {
            console.error(`[WebSocket] ⚠️ Error on ${wsUrl}:`, err);
        });
    });

    // Navigate explicitly to catch the initial connection gracefully on our fresh tab
    await page.goto('https://www.freelancer.com/dashboard', { waitUntil: 'domcontentloaded' });
    
    console.log('\n✅ Page loaded successfully.');
    console.log('👀 Listening for WebSockets. You can now manually log in or interact with the page.');
    console.log('⏹️  Press Ctrl+C in your terminal to exit.');

    // Keeping the script running for 15 minutes to allow for manual interaction
    await page.waitForTimeout(15 * 60 * 1000); 

    await closeBrowser();
}

main().catch((err) => {
    console.error('Fatal error during execution:', err);
    process.exit(1);
});
