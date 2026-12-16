import io
import sqlite3
import unittest
from contextlib import closing

from tests.backend.base import PsrFmTestCase


class HardeningTests(PsrFmTestCase):
    def _login_admin(self):
        client = self.app_module.app.test_client()
        response = client.post('/api/setup', headers={'X-CSRF-Token': self._csrf_token(client)}, json={
            'username': 'admin',
            'password': 'secret123',
        })
        self.assertEqual(response.status_code, 200)
        return client, self._csrf_token_from_response(response)

    def test_login_limit_per_username_ignores_changing_ip(self):
        from services.common import LOGIN_USER_RATE_LIMIT_MAX_ATTEMPTS

        client, _ = self._login_admin()
        client.post('/api/logout', headers={'X-CSRF-Token': self._csrf_token(client)})

        for index in range(LOGIN_USER_RATE_LIMIT_MAX_ATTEMPTS):
            response = client.post(
                '/api/login',
                headers={'X-CSRF-Token': self._csrf_token(client)},
                environ_overrides={'REMOTE_ADDR': f'10.1.{index // 250}.{index % 250 + 1}'},
                json={'username': 'admin', 'password': 'wrong-password'},
            )
            self.assertEqual(response.status_code, 401)

        limited = client.post(
            '/api/login',
            headers={'X-CSRF-Token': self._csrf_token(client)},
            environ_overrides={'REMOTE_ADDR': '10.9.9.9'},
            json={'username': 'admin', 'password': 'secret123'},
        )
        self.assertEqual(limited.status_code, 429)

    def test_poster_cutout_rejects_huge_pixel_dimensions(self):
        from PIL import Image

        client, csrf = self._login_admin()
        buffer = io.BytesIO()
        # 1-bit 8000x8000 PNG: tiny on disk, 64M pixels once decoded.
        Image.new('1', (8000, 8000), 1).save(buffer, format='PNG')
        buffer.seek(0)

        response = client.post(
            '/api/poster/cutout',
            headers={'X-CSRF-Token': csrf},
            data={'image': (buffer, 'big.png')},
            content_type='multipart/form-data',
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn('too large', response.get_json()['error'])

    def test_listen_rejects_wrong_types_with_400(self):
        client, csrf = self._login_admin()
        song_id = self._create_song()

        for payload in (
            {'song_id': [1], 'playback_session_id': 'abc', 'seconds': 1},
            {'song_id': {'a': 1}, 'playback_session_id': 'abc', 'seconds': 1},
            {'song_id': True, 'playback_session_id': 'abc', 'seconds': 1},
            {'song_id': song_id, 'playback_session_id': ['abc'], 'seconds': 1},
            {'song_id': song_id, 'playback_session_id': 'bad id!', 'seconds': 1},
        ):
            response = client.post('/api/listen', headers={'X-CSRF-Token': csrf}, json=payload)
            self.assertEqual(response.status_code, 400, payload)

    def test_update_song_lyrics_reports_success_without_track(self):
        from services.database import update_song_lyrics

        song_id = self._create_song()
        with closing(sqlite3.connect(self.app_module.DATABASE_PATH)) as conn:
            conn.execute('UPDATE songs SET track_id = NULL WHERE id = ?', (song_id,))
            conn.commit()

        self.assertTrue(update_song_lyrics(self.app_module.DATABASE_PATH, song_id, 'la la', '', status='found'))
        self.assertFalse(update_song_lyrics(self.app_module.DATABASE_PATH, 999999, 'x', '', status='found'))

    def test_healthz_hides_disk_from_anonymous_and_survives_maintenance(self):
        anonymous = self.app_module.app.test_client()
        body = anonymous.get('/healthz').get_json()
        self.assertEqual(body['status'], 'ok')
        self.assertNotIn('disk', body)

        admin, _ = self._login_admin()
        self.assertIn('disk', admin.get('/healthz').get_json())

        self.app_module.MAINTENANCE_MODE = True
        try:
            self.assertEqual(anonymous.get('/healthz').status_code, 200)
            self.assertEqual(anonymous.get('/login').status_code, 503)
        finally:
            self.app_module.MAINTENANCE_MODE = False

    def test_socketio_origins_unset_means_same_origin(self):
        parse = self.app_module._parse_socketio_origins
        self.assertIsNone(parse(''))
        self.assertIsNone(parse(None))
        self.assertEqual(parse('*'), '*')
        self.assertEqual(parse('https://a.example, http://b.example:5000'), ['https://a.example', 'http://b.example:5000'])


if __name__ == '__main__':
    unittest.main()
