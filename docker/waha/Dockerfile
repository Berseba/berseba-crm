# WAHA NOWEB with two Baileys fixes (see patch-baileys.mjs). publish-waha.yml always passes BASE
# (one base per architecture); this default only serves a local amd64 build and follows BASE_AMD64.
ARG BASE=devlikeapro/waha:latest-2026.10.1
FROM ${BASE}
COPY patch-baileys.mjs /tmp/patch-baileys.mjs
RUN node /tmp/patch-baileys.mjs \
 && node --check /app/node_modules/@adiwajshing/baileys/lib/Socket/socket.js \
 && node --check /app/node_modules/@adiwajshing/baileys/lib/Socket/messages-recv.js \
 && rm /tmp/patch-baileys.mjs
LABEL org.opencontainers.image.description="WAHA NOWEB + Berseba patches for waha#2346 and waha#2349"
