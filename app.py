"""Local-only server for DubAhead."""
import sys
sys.dont_write_bytecode = True
import asyncio
import time
import webbrowser
from aiohttp import web
from engine import HERE, WORK, VOICES, Engine, VoiceMap, np

PORT = 48761
ORIGIN = f'http://127.0.0.1:{PORT}'
engine = None
voices = {}
gate = asyncio.Lock()


@web.middleware
async def private(request, handler):
    if request.host != f'127.0.0.1:{PORT}' or request.headers.get('Origin', ORIGIN) != ORIGIN:
        raise web.HTTPForbidden()
    r = await handler(request)
    r.headers['Cache-Control'] = 'no-store'
    r.headers['X-Frame-Options'] = 'DENY'
    r.headers['Cross-Origin-Resource-Policy'] = 'same-origin'
    r.headers['Content-Security-Policy'] = ("default-src 'self'; style-src 'self' 'unsafe-inline'; "
                                           "media-src 'self' blob: data:; frame-ancestors 'none'; object-src 'none'")
    return r


async def file(request):
    path = request.path
    if path == '/sample.mp4':
        return web.FileResponse(WORK / 'sample.mp4')
    return web.FileResponse(HERE / ('index.html' if path == '/' else path[1:]))


async def chunk(request):
    if request.headers.get('Origin') != ORIGIN or request.content_type != 'application/octet-stream':
        raise web.HTTPForbidden()
    session = request.headers.get('X-Session','')
    mode = request.query.get('voice','auto')
    target = request.query.get('target')
    if target not in VOICES:
        raise web.HTTPBadRequest(text='Choose Hindi or English in the updated player.')
    if not session or len(session)>64 or mode not in ('auto','0','1','match'):
        raise web.HTTPBadRequest()
    body = await request.read()
    if len(body)%2 or not 0 < len(body) <= 32000*12:
        raise web.HTTPBadRequest()
    data = np.frombuffer(body, dtype='<i2').astype(np.float32)/32768
    async with gate:
        if len(voices) >= 6 and session not in voices:
            del voices[next(iter(voices))]
        refs = voices.setdefault(session, VoiceMap())
        refs.updated = time.monotonic()
        response = await asyncio.to_thread(engine.process, data, refs, mode, request.query.get('more')=='1',target)
    return web.json_response(response)


async def clear(request):
    if request.headers.get('Origin') != ORIGIN:
        raise web.HTTPForbidden()
    voices.pop(request.headers.get('X-Session',''),None)
    return web.Response(status=204)


async def expire():
    while True:
        await asyncio.sleep(30)
        for session, refs in list(voices.items()):
            if time.monotonic()-refs.updated>120:
                voices.pop(session,None)


async def main():
    global engine
    app = web.Application(middlewares=[private],client_max_size=400000)
    for item in ('/', '/player.js', '/timeline.js', '/pcm.js', '/sample.mp4'):
        app.router.add_get(item, file)
    app.router.add_post('/chunk',chunk)
    app.router.add_post('/clear',clear)
    runner = web.AppRunner(app, access_log=None)
    await runner.setup()
    site = web.TCPSite(runner, '127.0.0.1', PORT)
    print('Loading local models...', flush=True)
    engine = Engine()
    try:
        await site.start()
    except OSError as ex:
        if getattr(ex,'winerror',None)==10048 or ex.errno==10048:
            if '--open' in sys.argv:
                webbrowser.open(ORIGIN)
            return
        raise
    print(f'Ready at {ORIGIN}  |  Press Ctrl+C to quit.', flush=True)
    if '--open' in sys.argv:
        webbrowser.open(ORIGIN)
    cleanup = asyncio.create_task(expire())
    try:
        await asyncio.Event().wait()
    finally:
        cleanup.cancel()
        await runner.cleanup()

if __name__ == '__main__':
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
