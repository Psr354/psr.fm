import math
import os
import time
from dotenv import load_dotenv
from flask import Flask, Request, current_app, request, jsonify, send_from_directory, render_template, redirect, url_for
from flask_login import LoginManager, login_required, current_user
from flask_socketio import SocketIO, join_room
from flask_wtf.csrf import CSRFProtect, generate_csrf, validate_csrf
from flask_compress import Compress
from werkzeug.middleware.proxy_fix import ProxyFix

from services.database import init_db, validate_user_session, touch_user_last_active
from services.downloader import download_queue, start_worker  # noqa: F401
from services.lyrics import search_lyrics  # noqa: F401
from services.common import (
    User, get_db, get_database_path, get_user_status_bar_color, reset_rate_limits,
    LOGIN_RATE_LIMIT_MAX_ATTEMPTS,  # noqa: F401
    MAX_REQUEST_BYTES, LARGE_BODY_ENDPOINTS
)

from routes.auth import auth_bp
from routes.playlists import playlists_bp
from routes.songs import songs_bp
from routes.lyrics import lyrics_bp
from routes.recap import recap_bp
from routes.user_settings import user_settings_bp

# Fix compatibility between Flask 3.1.3+ and Flask-SocketIO:
# In Flask 3.1.3+, RequestContext.session was refactored into a read-only property without a setter,
# which causes AttributeError when Flask-SocketIO assigns ctx.session = session_obj.
try:
    from flask.ctx import RequestContext
    _session_prop = getattr(RequestContext, 'session', None)
    if isinstance(_session_prop, property) and _session_prop.fset is None:
        RequestContext.session = property(
            _session_prop.fget,
            lambda self, val: setattr(self, '_session', val),
            _session_prop.fdel,
            _session_prop.__doc__
        )
except Exception:
    pass

BASE_DIR = os.path.abspath(os.path.dirname(__file__))
load_dotenv(os.path.join(BASE_DIR, '.env'))


class SizeLimitedRequest(Request):
    """Only upload endpoints may use the large MAX_CONTENT_LENGTH."""

    @property
    def max_content_length(self):
        limit = current_app.config['MAX_CONTENT_LENGTH']
        return limit if self.endpoint in LARGE_BODY_ENDPOINTS else min(limit, MAX_REQUEST_BYTES)


app = Flask(__name__)
app.request_class = SizeLimitedRequest
secret_key = os.environ.get('SECRET_KEY')
if not secret_key and (os.environ.get('FLASK_ENV', '').lower() == 'production' or os.environ.get('PSR_FM_ENV', '').lower() == 'production'):
    raise RuntimeError('SECRET_KEY must be configured in production')
app.secret_key = secret_key or os.urandom(32).hex()

trusted_proxy_count = int(os.environ.get('PSR_FM_TRUSTED_PROXY_COUNT', '0'))
if trusted_proxy_count:
    app.wsgi_app = ProxyFix(
        app.wsgi_app,
        x_for=trusted_proxy_count,
        x_proto=trusted_proxy_count,
        x_host=trusted_proxy_count,
    )

app.config['SEND_FILE_MAX_AGE_DEFAULT'] = 0
app.config['MAX_CONTENT_LENGTH'] = int(os.environ.get(
    'PSR_FM_MAX_CONTENT_LENGTH', 55 * 1024 * 1024
))
COOKIE_SECURE = os.environ.get('PSR_FM_COOKIE_SECURE', '').strip().lower() in ('1', 'true', 'yes')
app.config['SESSION_COOKIE_HTTPONLY'] = True
app.config['SESSION_COOKIE_SAMESITE'] = 'Lax'
app.config['SESSION_COOKIE_SECURE'] = COOKIE_SECURE
app.config['REMEMBER_COOKIE_HTTPONLY'] = True
app.config['REMEMBER_COOKIE_SAMESITE'] = 'Lax'
app.config['REMEMBER_COOKIE_SECURE'] = COOKIE_SECURE

Compress(app)

DATA_DIR = os.path.join(BASE_DIR, 'data')
DOWNLOAD_DIR = os.environ.get('PSR_FM_DOWNLOAD_DIR', os.path.join(DATA_DIR, 'downloads'))
LIBRARY_DIR = os.path.join(DOWNLOAD_DIR, 'library')
ALBUM_ART_DIR = os.environ.get('PSR_FM_ALBUM_ART_DIR', os.path.join(DATA_DIR, 'album_art'))
DATABASE_PATH = os.environ.get('PSR_FM_DATABASE_PATH', os.path.join(DATA_DIR, 'psr_fm.sqlite3'))
DATABASE_DIR = os.path.dirname(DATABASE_PATH) or DATA_DIR

app.config['DATABASE_PATH'] = DATABASE_PATH
app.config['DOWNLOAD_DIR'] = DOWNLOAD_DIR
app.config['LIBRARY_DIR'] = LIBRARY_DIR
app.config['ALBUM_ART_DIR'] = ALBUM_ART_DIR

os.makedirs(DOWNLOAD_DIR, exist_ok=True)
os.makedirs(LIBRARY_DIR, exist_ok=True)
os.makedirs(ALBUM_ART_DIR, exist_ok=True)
os.makedirs(DATABASE_DIR, exist_ok=True)
reset_rate_limits()

# CSRF configuration
app.config['WTF_CSRF_CHECK_DEFAULT'] = False
csrf = CSRFProtect(app)

login_manager = LoginManager()
login_manager.init_app(app)
login_manager.login_view = 'auth.login_page'
login_manager.login_message = None

def _parse_socketio_origins(raw_value):
    cleaned = (raw_value or '').strip()
    if not cleaned:
        return None
    if cleaned == '*':
        return '*'
    origins = [origin.strip() for origin in cleaned.split(',') if origin.strip()]
    return origins or None


# Unset means same-origin only (the library default). Set PSR_FM_SOCKETIO_ORIGINS to a
# comma-separated allowlist for cross-device access from other hostnames; '*' is explicit opt-in.
socketio_origins = _parse_socketio_origins(os.environ.get('PSR_FM_SOCKETIO_ORIGINS', ''))
socketio = SocketIO(app, cors_allowed_origins=socketio_origins, async_mode='threading')
app.socketio = socketio

init_db(DATABASE_PATH)
try:
    from routes.playlists import warm_poster_cutout_session
    warm_poster_cutout_session(os.path.join(DATABASE_DIR, 'u2net'))
except Exception as exc:
    app.logger.exception('Could not start poster cutout warm-up: %s', exc)
if os.environ.get('PSR_FM_DISABLE_WORKER') != '1':
    start_worker(DATABASE_PATH, DOWNLOAD_DIR, ALBUM_ART_DIR, socketio)

MAINTENANCE_MODE = os.environ.get('PSR_FM_MAINTENANCE_MODE', '').strip().lower() in ('1', 'true', 'yes')


@app.before_request
def maintenance_check():
    # Keep the container health check passing while maintenance mode is on.
    if MAINTENANCE_MODE and request.path != '/healthz':
        return render_template('maintenance.html'), 503


CSP_POLICY = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; "
    "font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com data:; "
    "img-src 'self' data: blob:; "
    "media-src 'self' blob: data:; "
    "connect-src 'self' ws: wss: https://cdnjs.cloudflare.com; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "frame-ancestors 'self'"
)


@app.after_request
def set_csrf_cookie(response):
    response.headers.setdefault('X-Content-Type-Options', 'nosniff')
    response.headers.setdefault('X-Frame-Options', 'SAMEORIGIN')
    response.headers.setdefault('Referrer-Policy', 'strict-origin-when-cross-origin')
    response.headers.setdefault('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    if COOKIE_SECURE:
        response.headers.setdefault('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')

    is_static_path = request.path.startswith('/static/')
    if not is_static_path:
        response.headers.setdefault('Content-Security-Policy', CSP_POLICY)
        token = generate_csrf()
        response.set_cookie(
            'csrf_token',
            token,
            httponly=False,
            samesite='Lax',
            secure=COOKIE_SECURE,
        )
    if response.status_code == 200:
        if request.path.startswith('/static/album_art/'):
            response.cache_control.max_age = 31536000
            response.cache_control.private = True
            response.cache_control.public = False
        elif request.path.endswith(('.jpg', '.jpeg', '.png', '.webp', '.gif', '.svg')):
            response.cache_control.max_age = 31536000
            response.cache_control.public = True
    return response


@app.before_request
def csrf_protect():
    if request.method in ['POST', 'PUT', 'DELETE', 'PATCH']:
        token = request.headers.get('X-CSRF-Token') or request.form.get('csrf_token')
        if not token:
            return jsonify({'error': 'CSRF token missing'}), 403
        try:
            validate_csrf(token)
        except Exception:
            return jsonify({'error': 'Invalid CSRF token'}), 403


@login_manager.user_loader
def load_user(user_id):
    raw = str(user_id or '')
    parts = raw.split(':')
    # A cookie without a device token cannot be revoked or expired, so it is not accepted.
    if len(parts) != 3:
        return None
    uid_part, token, device_token = parts
    if not uid_part.isdigit() or not token:
        return None
    uid = int(uid_part)
    conn = get_db()
    row = conn.execute(
        'SELECT id, username, role, session_token FROM users WHERE id = ? AND session_token = ?',
        (uid, token),
    ).fetchone()
    if not row:
        return None
    if not validate_user_session(conn, uid, device_token):
        return None
    touch_user_last_active(conn, get_database_path(), uid)
    return User(
        id=row['id'],
        username=row['username'],
        role=row['role'],
        session_token=row['session_token'],
        device_token=device_token,
    )


@login_manager.unauthorized_handler
def unauthorized():
    if request.path.startswith('/api/'):
        return jsonify({'error': 'Unauthorized'}), 401
    return redirect(url_for('auth.login_page'))


@socketio.on('connect')
def on_socket_connect():
    if not current_user.is_authenticated:
        app.logger.warning('Socket.IO connection rejected: unauthenticated (sid=%s)', getattr(request, 'sid', None))
        return False
    room = f'user_{current_user.id}'
    join_room(room)
    app.logger.info('Socket.IO connected: sid=%s, user=%s (room=%s)', getattr(request, 'sid', None), current_user.username, room)


@socketio.on('disconnect')
def on_socket_disconnect():
    user_desc = current_user.username if current_user.is_authenticated else 'anonymous'
    app.logger.info('Socket.IO disconnected: sid=%s, user=%s', getattr(request, 'sid', None), user_desc)


@socketio.on('time_sync')
def on_socket_time_sync(data):
    t0 = data.get('t0') if isinstance(data, dict) else None
    return {'t0': t0, 'server_time': int(time.time() * 1000)}


@socketio.on('volume_sync')
def on_socket_volume_sync(data):
    if not current_user.is_authenticated or not isinstance(data, dict):
        return {'status': 'error'}
    vol = data.get('volume')
    is_muted = bool(data.get('isMuted', False))
    device_id = data.get('deviceId')
    if vol is not None and isinstance(vol, (int, float)) and math.isfinite(vol):
        vol = max(0.0, min(1.0, float(vol)))
        room = f'user_{current_user.id}'
        socketio.emit('volume_sync', {
            'volume': vol,
            'isMuted': is_muted,
            'deviceId': device_id
        }, room=room, include_self=False)
        try:
            from services.database import get_user_playback_state, save_user_playback_state
            st = get_user_playback_state(DATABASE_PATH, current_user.id)
            if st and isinstance(st, dict):
                st['volume'] = vol
                st['isMuted'] = is_muted
                save_user_playback_state(DATABASE_PATH, current_user.id, st)
        except Exception as e:
            app.logger.warning('Failed to persist volume sync: %s', e)
        return {'status': 'success'}
    return {'status': 'error'}


@socketio.on('playback_state_sync')
def on_playback_state_sync(data):
    if not current_user.is_authenticated or not isinstance(data, dict):
        return {'status': 'error', 'message': 'Unauthorized'}
    from routes.user_settings import _validate_playback_payload
    from services.database import save_user_playback_state
    validated, error = _validate_playback_payload(data)
    if error:
        return {'status': 'error', 'message': error}
    server_time = int(time.time() * 1000)
    validated['server_time'] = server_time
    room = f'user_{current_user.id}'
    socketio.emit('playback_sync', validated, room=room, include_self=False)
    try:
        save_user_playback_state(DATABASE_PATH, current_user.id, validated)
    except Exception as e:
        app.logger.warning('Failed to persist playback state from socket: %s', e)
    return {'status': 'success', 'server_time': server_time}


@app.teardown_appcontext
def close_connection(exception):
    from flask import g
    db = getattr(g, 'db', None)
    if db is not None:
        db.close()


_asset_version_cache = {}


def get_asset_version(filename):
    """Generate cache-busting version based on file modification timestamp."""
    cached = _asset_version_cache.get(filename)
    if cached is not None:
        return cached
    static_folder = app.static_folder or os.path.join(BASE_DIR, 'static')
    filepath = os.path.join(static_folder, filename)
    try:
        mtime = str(int(os.path.getmtime(filepath)))
    except OSError:
        mtime = '1'
    _asset_version_cache[filename] = mtime
    return mtime


@app.context_processor
def inject_asset_version():
    return dict(asset_version=get_asset_version)


@app.route('/healthz')
def healthz():
    try:
        get_db().execute('SELECT 1').fetchone()
        payload = {'status': 'ok', 'database': 'ok'}
        download_dir = app.config.get('DOWNLOAD_DIR') or DOWNLOAD_DIR
        # Disk figures are only for signed-in admins; the probe itself stays anonymous.
        if current_user.is_authenticated and current_user.role == 'admin' and download_dir and os.path.exists(download_dir):
            import shutil
            usage = shutil.disk_usage(download_dir)
            payload['disk'] = {'free_bytes': usage.free, 'total_bytes': usage.total}
        return jsonify(payload), 200
    except Exception as e:
        app.logger.warning('Health check failed: %s', e)
        return jsonify({'status': 'error'}), 503


@app.route('/')
@login_required
def index():
    status_bar_color = get_user_status_bar_color(current_user.id)
    return render_template('index.html', status_bar_color=status_bar_color)


@app.route('/site.webmanifest')
def site_webmanifest():
    status_bar_color = '#070908'
    if current_user.is_authenticated:
        status_bar_color = get_user_status_bar_color(current_user.id)
    manifest_data = {
        "name": "psr.fm",
        "short_name": "psr.fm",
        "description": "Personal Self-Hosted Music Streaming Server",
        "id": "/",
        "start_url": "/",
        "scope": "/",
        "display": "standalone",
        "background_color": "#070908",
        "theme_color": status_bar_color,
        "launch_handler": {
            "client_mode": "focus-existing"
        },
        "icons": [
            { "src": "/static/img/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
            { "src": "/static/img/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
            { "src": "/static/img/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "maskable" },
            { "src": "/static/img/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
        ]
    }
    resp = jsonify(manifest_data)
    resp.mimetype = 'application/manifest+json'
    resp.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
    return resp


@app.route('/static/album_art/<path:filename>')
@login_required
def serve_album_art(filename):
    """Serve runtime album and playlist artwork from ALBUM_ART_DIR."""
    base_name = os.path.basename(filename)
    if base_name.startswith('pl_cover_'):
        owned = get_db().execute(
            'SELECT 1 FROM playlists WHERE cover_art = ? AND user_id = ?',
            (base_name, current_user.id),
        ).fetchone()
        if not owned:
            return jsonify({'error': 'Not found'}), 404
    return send_from_directory(app.config.get('ALBUM_ART_DIR') or ALBUM_ART_DIR, filename)


@app.route('/service-worker.js')
def service_worker():
    """Expose the worker at the domain root so it can control the app and audio URLs."""
    response = send_from_directory(app.static_folder or os.path.join(BASE_DIR, 'static'), 'service-worker.js', mimetype='application/javascript')
    response.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate'
    response.headers['Service-Worker-Allowed'] = '/'
    return response


# Register Blueprints
app.register_blueprint(auth_bp)
app.register_blueprint(playlists_bp)
app.register_blueprint(songs_bp)
app.register_blueprint(lyrics_bp)
app.register_blueprint(recap_bp)
app.register_blueprint(user_settings_bp)


if __name__ == '__main__':
    socketio.run(app, host='0.0.0.0', port=5000, debug=False, allow_unsafe_werkzeug=True)
