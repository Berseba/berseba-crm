// Patches the Baileys 7.0.0-rc14 bundled in WAHA NOWEB for two upstream bugs that leave sessions WORKING but deaf:
//  1) devlikeapro/waha#2346 / WhiskeySockets/Baileys#2858 (fix PR #2883): top-level <status> stanzas are never acked,
//     so WhatsApp kills the stream ("Stream Errored (ack)") every ~50 min.
//  2) devlikeapro/waha#2349 / WhiskeySockets/Baileys#2810: only ONE offline_batch (100) is ever requested; with a bigger
//     offline queue the server holds live messages back forever. Keep requesting batches every 5 s until <ib><offline>,
//     with a per-connection cap; on cap, flush the buffer and reconnect so the next connection resumes the queue.
// Every replacement asserts it matched exactly once, so a different Baileys build fails the image build loudly.
import fs from 'node:fs';
const B = '/app/node_modules/@adiwajshing/baileys/lib/Socket/';
function patch(file, pairs) {
  let s = fs.readFileSync(B + file, 'utf8');
  for (const [from, to] of pairs) {
    const n = s.split(from).length - 1;
    if (n !== 1) { console.error(`PATCH FAILED in ${file}: expected 1 match, found ${n} for:\n${from}`); process.exit(1); }
    s = s.replace(from, to);
  }
  fs.writeFileSync(B + file, s);
  console.log(`patched ${file}`);
}

patch('messages-recv.js', [
  [`    const offlineNodeProcessor = makeOfflineNodeProcessor(new Map([
        ['message', handleMessage],
        ['call', handleCall],
        ['receipt', handleReceipt],
        ['notification', handleNotification]
    ]), {`,
   `    // [berseba patch, waha#2346] ack top-level <status> stanzas; unacked they kill the stream every ~50 min
    const handleStatus = async (node) => {
        try {
            await sendMessageAck(node);
        }
        catch (error) {
            onUnexpectedError(error, 'acking status stanza');
        }
    };
    const offlineNodeProcessor = makeOfflineNodeProcessor(new Map([
        ['message', handleMessage],
        ['call', handleCall],
        ['receipt', handleReceipt],
        ['notification', handleNotification],
        ['status', handleStatus]
    ]), {`],
  [`    ws.on('CB:notification', async (node) => {
        await processNode('notification', node, 'handling notification', handleNotification);
    });`,
   `    ws.on('CB:notification', async (node) => {
        await processNode('notification', node, 'handling notification', handleNotification);
    });
    ws.on('CB:status', async (node) => {
        await processNode('status', node, 'acking status stanza', handleStatus).catch(error => onUnexpectedError(error, 'acking status stanza'));
    });`],
]);

patch('socket.js', [
  [`    ws.on('CB:ib,,offline_preview', async (node) => {
        logger.info('offline preview received', JSON.stringify(node));
        await sendNode({
            tag: 'ib',
            attrs: {},
            content: [{ tag: 'offline_batch', attrs: { count: '100' } }]
        });
    });`,
   `    // [berseba patch, waha#2349] keep requesting offline batches until <ib><offline> arrives
    const OFFLINE_BATCH_INTERVAL_MS = 5000;
    const OFFLINE_MIN_REQUESTS = 200;
    let offlineAwaitingEnd = false;
    let offlineRequests = 0;
    let offlineCap = OFFLINE_MIN_REQUESTS;
    let offlineTimer;
    let offlineRequestInFlight = false;
    const requestOfflineBatch = async () => {
        if (offlineRequestInFlight) {
            return;
        }
        offlineRequestInFlight = true;
        offlineRequests++;
        try {
            await sendNode({
                tag: 'ib',
                attrs: {},
                content: [{ tag: 'offline_batch', attrs: { count: '100' } }]
            });
        }
        finally {
            offlineRequestInFlight = false;
        }
    };
    const stopOfflineWatch = () => {
        offlineAwaitingEnd = false;
        if (offlineTimer) {
            clearTimeout(offlineTimer);
            offlineTimer = undefined;
        }
    };
    const armOfflineWatch = () => {
        if (!offlineAwaitingEnd) {
            return;
        }
        if (offlineTimer) {
            clearTimeout(offlineTimer);
        }
        offlineTimer = setTimeout(() => {
            offlineTimer = undefined;
            if (!offlineAwaitingEnd || !ws.isOpen) {
                return;
            }
            if (offlineRequests >= offlineCap) {
                logger.warn({ requests: offlineRequests }, 'offline queue still open after max batch requests, reconnecting');
                stopOfflineWatch();
                ev.flush();
                void end(new Boom('Offline queue not drained', { statusCode: DisconnectReason.connectionClosed }));
                return;
            }
            logger.info({ request: offlineRequests + 1 }, 'offline queue still open, requesting next offline batch');
            armOfflineWatch();
            requestOfflineBatch().catch(err => logger.warn({ err }, 'failed to request next offline batch'));
        }, OFFLINE_BATCH_INTERVAL_MS);
    };
    socketEndHandlers.push(() => stopOfflineWatch());
    ws.on('CB:ib,,offline_preview', async (node) => {
        const preview = getBinaryNodeChild(node, 'offline_preview')?.attrs;
        logger.info({ preview }, 'offline preview received');
        const total = Number(preview?.count);
        offlineCap = Math.max(offlineCap, Number.isFinite(total) ? Math.ceil(total / 50) + 20 : 0);
        if (offlineAwaitingEnd) {
            return;
        }
        offlineAwaitingEnd = true;
        armOfflineWatch();
        try {
            await requestOfflineBatch();
        }
        catch (err) {
            logger.warn({ err }, 'failed to request first offline batch');
        }
    });`],
  [`        logger.info(\`handled \${offlineNotifs} offline messages/notifications\`);`,
   `        logger.info(\`handled \${offlineNotifs} offline messages/notifications\`);
        stopOfflineWatch();`],
]);
