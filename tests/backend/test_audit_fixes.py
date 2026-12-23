import os
import threading
from unittest import mock

import requests

from tests.backend.base import PsrFmTestCase


class AuditFixTests(PsrFmTestCase):
    def setUp(self):
        super().setUp()
        self.app = self.app_module.app
        self.admin, self.headers = self._sign_in('/api/setup', 'admin')

    def _sign_in(self, url, username):
        client = self.app.test_client()
        token = self._csrf_token_from_response(client.get('/setup' if url == '/api/setup' else '/login'))
        response = client.post(url, json={'username': username, 'password': 'secret123'},
                               headers={'X-CSRF-Token': token})
        self.assertEqual(response.status_code, 200)
        return client, {'X-CSRF-Token': self._csrf_token_from_response(client.get('/'))}

    def _new_user(self, username='bob'):
        from services.database import create_user
        create_user(self.app_module.DATABASE_PATH, username, 'secret123')
        return self._sign_in('/api/login', username)

    def _query(self, sql, *args):
        from services.database import get_db_connection
        conn = get_db_connection(self.app_module.DATABASE_PATH)
        try:
            row = conn.execute(sql, args).fetchone()
            conn.commit()
            return row
        finally:
            conn.close()

    def test_oversized_login_body_and_username_are_not_retained(self):
        from services import common
        client = self.app.test_client()
        headers = {'X-CSRF-Token': self._csrf_token(client)}
        huge = client.post('/api/login', json={'username': 'a' * (2 * 1024 * 1024), 'password': 'x'}, headers=headers)
        self.assertEqual(huge.status_code, 413)
        long_name = client.post('/api/login', json={'username': 'a' * 1000, 'password': 'x'}, headers=headers)
        self.assertEqual(long_name.status_code, 401)
        self.assertEqual(common._login_rate_limit_state, {})

    def test_parallel_guesses_cannot_exceed_login_limit(self):
        clients = [self.app.test_client() for _ in range(20)]
        tokens = [self._csrf_token(client) for client in clients]
        codes = []
        barrier = threading.Barrier(len(clients))

        def guess(client, token):
            barrier.wait()
            codes.append(client.post('/api/login', json={'username': 'admin', 'password': 'wrong-pass'},
                                     headers={'X-CSRF-Token': token}).status_code)

        threads = [threading.Thread(target=guess, args=pair) for pair in zip(clients, tokens)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(codes.count(401), 5)
        self.assertEqual(codes.count(429), 15)

    def test_failed_refresh_keeps_cached_lyrics(self):
        song_id = self._create_song(lyrics='OLD', lyrics_status='found')
        offline = requests.ConnectionError('offline')
        with mock.patch('services.lyrics.requests.request', side_effect=offline):
            response = self.admin.post(f'/api/songs/{song_id}/lyrics', json={}, headers=self.headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self._query('SELECT lyrics FROM songs WHERE id = ?', song_id)['lyrics'], 'OLD')

    def test_outage_does_not_mark_song_as_not_found(self):
        song_id = self._create_song()
        offline = requests.ConnectionError('offline')
        with mock.patch('services.lyrics.requests.request', side_effect=offline):
            response = self.admin.post(f'/api/songs/{song_id}/lyrics', json={}, headers=self.headers)
        self.assertEqual(response.status_code, 503)
        self.assertEqual(self._query('SELECT lyrics_status FROM songs WHERE id = ?', song_id)['lyrics_status'], 'none')

    def test_refresh_does_not_write_to_another_users_song(self):
        bob, headers = self._new_user()
        song_id = self._create_song(lyrics='ADMIN COPY', lyrics_status='found')
        with mock.patch.object(self.app_module, 'search_lyrics', return_value={'lyrics': 'NEW'}):
            response = bob.post(f'/api/songs/{song_id}/lyrics', json={}, headers=headers)
        self.assertEqual(response.get_json()['lyrics'], 'NEW')
        self.assertEqual(self._query('SELECT lyrics FROM songs WHERE id = ?', song_id)['lyrics'], 'ADMIN COPY')

    def test_live_stream_is_rejected_before_download(self):
        from services import downloader
        ydl = mock.MagicMock()
        ydl.__enter__.return_value = ydl
        ydl.extract_info.return_value = {'id': 'abcdefghijk', 'is_live': True, 'duration': None}
        task = {'url': 'https://www.youtube.com/live/abcdefghijk', 'playlist_ids': [], 'user_id': 1}
        with mock.patch.object(downloader.yt_dlp, 'YoutubeDL', return_value=ydl):
            with self.assertRaises(downloader.DownloadUserError):
                downloader.process_download(task, self.app_module.DATABASE_PATH,
                                            self.app_module.DOWNLOAD_DIR, self.app_module.ALBUM_ART_DIR)
        ydl.download.assert_not_called()

    def test_quota_applies_to_downloads_and_library_adds(self):
        bob, headers = self._new_user()
        song_id = self._create_song()
        playlist_id = self._create_playlist(user_id=2)
        body = {'playlist_ids': [playlist_id]}
        with mock.patch('services.common.user_storage_quota_bytes', return_value=1):
            added = bob.post(f'/api/library-songs/{song_id}/add', json=body, headers=headers)
        self.assertEqual(added.status_code, 413)
        self._create_song(user_id=2, filename='bob-own.mp3')
        with mock.patch('services.common.user_storage_quota_bytes', return_value=1):
            queued = bob.post('/api/download', json={**body, 'url': 'https://youtu.be/abcdefghijk'},
                              headers=headers)
        self.assertEqual(queued.status_code, 413)

    def test_queue_alternates_between_users(self):
        from services.downloader import PersistentDownloadQueue
        jobs = PersistentDownloadQueue()
        for user_id, job in ((1, 'a1'), (1, 'a2'), (1, 'a3'), (2, 'b1'), (3, 'c1')):
            jobs.put({'user_id': user_id, 'job_id': job})
        order = [jobs.get_nowait()['job_id'] for _ in range(5)]
        self.assertEqual(order, ['a1', 'b1', 'c1', 'a2', 'a3'])

    def test_idle_session_expires(self):
        self.assertEqual(self.admin.get('/api/me').status_code, 200)
        self._query("UPDATE user_sessions SET last_seen_at = datetime('now', '-31 days')")
        self.assertEqual(self.admin.get('/api/me').status_code, 401)

    def test_scripts_are_same_origin_only(self):
        policy = self.admin.get('/').headers['Content-Security-Policy']
        self.assertIn("script-src 'self';", policy)
