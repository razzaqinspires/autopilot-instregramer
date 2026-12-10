import importlib.util
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

BRIDGE_PATH = Path(__file__).resolve().parents[1] / "python" / "instagram_bridge.py"
SPEC = importlib.util.spec_from_file_location("autopilot_instagram_bridge", BRIDGE_PATH)
BRIDGE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = BRIDGE
SPEC.loader.exec_module(BRIDGE)


class FakeClient:
    def __init__(self):
        self.settings = {}
        self.sessionid = None
        self.user_id = "123456"
        self.username = "sample_owner"
        self.device_settings = {"app_version": "449.0.0.52.84"}
        self.login_by_sessionid_calls = []
        self.password_login_calls = 0

    def load_settings(self, path):
        self.settings = json.loads(Path(path).read_text(encoding="utf-8"))
        self.sessionid = self.settings.get("cookies", {}).get("sessionid")

    def login_by_sessionid(self, sessionid):
        self.login_by_sessionid_calls.append(sessionid)
        self.sessionid = sessionid
        return True

    def login(self, username, password, **kwargs):
        self.password_login_calls += 1
        self.username = username
        self.sessionid = "123456:" + ("x" * 48)
        self.settings = {"cookies": {"sessionid": self.sessionid}}
        return True

    def dump_settings(self, path):
        Path(path).write_text(json.dumps(self.settings), encoding="utf-8")

    def account_info(self):
        return types.SimpleNamespace(
            username=self.username,
            pk="123456",
            full_name="Sample Owner",
            biography="",
            profile_pic_url=None,
            follower_count=10,
            following_count=20,
            media_count=3,
            is_private=False,
            is_verified=False,
            external_url=""
        )


class InstagramBridgeSessionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.session_file = Path(self.temp.name) / "session.json"
        self.client = FakeClient()

    def tearDown(self):
        self.temp.cleanup()

    def test_status_restore_uses_session_id_without_password_login(self):
        session_id = "123456:" + ("s" * 48)
        self.session_file.write_text(json.dumps({
            "cookies": {"sessionid": session_id},
            "device_settings": {"app_version": "449.0.0.52.84"}
        }), encoding="utf-8")

        with patch.object(BRIDGE, "import_client", return_value=lambda: self.client):
            restored = BRIDGE.restore_saved_session(self.session_file)

        self.assertIs(restored, self.client)
        self.assertEqual(self.client.login_by_sessionid_calls, [session_id])
        self.assertEqual(self.client.password_login_calls, 0)

    def test_status_does_not_fallback_to_password_login_without_session(self):
        with patch.object(BRIDGE, "import_client", return_value=lambda: self.client):
            with self.assertRaises(BRIDGE.SessionUnavailableError):
                BRIDGE.restore_saved_session(self.session_file)
        self.assertEqual(self.client.password_login_calls, 0)

    def test_sanitized_diagnostics_never_include_session_cookie(self):
        session_id = "123456:" + ("SECRET" * 12)
        self.session_file.write_text(json.dumps({
            "cookies": {"sessionid": session_id}
        }), encoding="utf-8")

        report = BRIDGE.safe_login_diagnostics(RuntimeError("failed"), self.client, self.session_file)
        serialized = json.dumps(report)
        self.assertTrue(report["saved_session_cookie_present"])
        self.assertNotIn(session_id, serialized)
        self.assertNotIn("SECRET", serialized)


if __name__ == "__main__":
    unittest.main()
