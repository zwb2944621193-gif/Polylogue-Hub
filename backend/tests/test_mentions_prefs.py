"""Tests for v2.2 Chapter 2: @member mentions, pinned_session_ids preferences, and removed global settings."""

from contextlib import ExitStack
from unittest import TestCase

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


ORIGIN = "https://polylogue.test"


class MentionsAndPrefsTests(TestCase):
    def setUp(self):
        self.stack = self.enterContext(ExitStack())
        self.settings = Settings(database=":memory:", admin_code="TABLE2", fake=True)
        self.app = create_app(self.settings)
        self.client = self.stack.enter_context(TestClient(self.app, base_url=ORIGIN))

        self.owner = self._reg("TABLE2", "owner_u", "房主", "OwnerPass99")
        self.ming = self._reg(self._invite(self.owner), "ming_u", "小明", "MingPass99")
        self.mingming = self._reg(self._invite(self.owner), "mingming_u", "小明明", "MingMing99")
        self.outsider = self._reg(self._invite(self.owner), "outsider_u", "局外人", "Outside99")

    def _req(self, method, path, actor, **kwargs):
        headers = {"Cookie": f"rt_session={actor['cookie']}", **kwargs.pop("headers", {})}
        return self.client.request(method, path, headers=headers, **kwargs)

    def _reg(self, code, username, name, password):
        r = self.client.post("/api/auth/register", json={
            "invite_code": code, "username": username, "name": name, "password": password,
        })
        self.assertEqual(r.status_code, 201, r.text)
        data = r.json()
        data["cookie"] = r.cookies.get("rt_session")
        self.client.cookies.clear()
        return data

    def _invite(self, actor):
        r = self._req("POST", "/api/invites", actor, json={"note": "test"})
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()["code"]

    def _room(self, creator, guests=(), title="Room"):
        ag = self._req("POST", "/api/agents", creator, json={
            "name": "Bot", "role": "", "provider_id": "compatible", "channel": "compatible",
            "model": "test-model", "base_url": "https://models.example.test/v1", "api_key": "secret-key-9999",
        }).json()
        rm = self._req("POST", "/api/sessions", creator, json={"title": title, "agent_ids": [ag["id"]]}).json()
        if guests:
            code = self._req("POST", f"/api/sessions/{rm['id']}/invites", creator).json()["code"]
            for g in guests:
                self.assertEqual(self._req("POST", "/api/sessions/join", g, json={"code": code}).status_code, 200)
        self.assertEqual(self._req("POST", f"/api/sessions/{rm['id']}/start", creator).status_code, 200)
        return rm, ag

    def test_global_settings_removed(self):
        self.assertEqual(self._req("GET", "/api/admin/settings", self.owner).status_code, 404)
        self.assertEqual(self._req("PATCH", "/api/admin/settings", self.owner, json={"default_model": "x"}).status_code, 404)

    def test_pinned_session_ids_lifecycle_and_filtering(self):
        rm1, _ = self._room(self.owner, title="Room 1")
        rm2, _ = self._room(self.owner, title="Room 2")
        outsider_rm, _ = self._room(self.outsider, title="Outsider Room")

        # Initial empty
        p0 = self._req("GET", "/api/preferences", self.owner).json()
        self.assertEqual(p0["pinned_session_ids"], [])

        # Pin rm2 then rm1, with duplicate and unauthorized room id
        r = self._req("PATCH", "/api/preferences", self.owner, json={
            "pinned_session_ids": [rm2["id"], rm1["id"], rm2["id"], outsider_rm["id"], "nonexistent_room"],
        })
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["pinned_session_ids"], [rm2["id"], rm1["id"]])

        # Persists on GET
        p1 = self._req("GET", "/api/preferences", self.owner).json()
        self.assertEqual(p1["pinned_session_ids"], [rm2["id"], rm1["id"]])

        # Unpin rm2 (full replacement)
        r2 = self._req("PATCH", "/api/preferences", self.owner, json={"pinned_session_ids": [rm1["id"]]})
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.json()["pinned_session_ids"], [rm1["id"]])

        # Clear all pins
        r3 = self._req("PATCH", "/api/preferences", self.owner, json={"pinned_session_ids": []})
        self.assertEqual(r3.status_code, 200)
        self.assertEqual(r3.json()["pinned_session_ids"], [])

        # Exceeding max 50 rejected by validation
        r4 = self._req("PATCH", "/api/preferences", self.owner, json={
            "pinned_session_ids": [f"r_{i}" for i in range(51)],
        })
        self.assertEqual(r4.status_code, 400)

        shared, _ = self._room(self.owner, guests=(self.ming,), title="Shared Room")
        pin = self._req("PATCH", "/api/preferences", self.ming, json={"pinned_session_ids": [shared["id"]]})
        self.assertEqual(pin.json()["pinned_session_ids"], [shared["id"]])
        unchanged = self._req("PATCH", "/api/preferences", self.ming, json={"session_flows": {shared["id"]: "pipe"}})
        self.assertEqual(unchanged.json()["pinned_session_ids"], [shared["id"]])
        removed = self._req("DELETE", f"/api/sessions/{shared['id']}/members/{self.ming['id']}", self.owner)
        self.assertEqual(removed.status_code, 200, removed.text)
        self.assertEqual(self._req("GET", "/api/preferences", self.ming).json()["pinned_session_ids"], [])

    def test_mentions_parsing_and_ws_push(self):
        rm, _ = self._room(self.owner, guests=(self.ming, self.mingming))

        # 1. Longest name first: @小明明 should NOT match @小明; CJK punctuation boundary works
        r1 = self._req("POST", f"/api/sessions/{rm['id']}/posts", self.owner, json={
            "content": "请@小明明，看一下这个接口！",
            "flow": "direct",
            "agent_ids": [],
            "attachments": [],
        })
        self.assertEqual(r1.status_code, 201, r1.text)
        self.assertEqual(r1.json()["mentioned_user_ids"], [self.mingming["id"]])

        # 2. Username match, order preserved, dedup, ignore self & non-member
        r2 = self._req("POST", f"/api/sessions/{rm['id']}/posts", self.owner, json={
            "content": "@房主 @局外人 @ming_u 你好，@小明明。再来一次 @小明",
            "flow": "direct",
            "agent_ids": [],
            "attachments": [],
        })
        self.assertEqual(r2.status_code, 201, r2.text)
        self.assertEqual(r2.json()["mentioned_user_ids"], [self.ming["id"], self.mingming["id"]])

        r3 = self._req("POST", f"/api/sessions/{rm['id']}/posts", self.owner, json={
            "content": "@小明明白 @小明明】 @ming_u/",
            "flow": "direct",
            "agent_ids": [],
            "attachments": [],
            "client_id": "legacy-mention",
        })
        self.assertEqual(r3.status_code, 201, r3.text)
        self.assertEqual(r3.json()["mentioned_user_ids"], [self.mingming["id"], self.ming["id"]])
        legacy = self.app.state.db.get("wb_posts", r3.json()["id"])
        del legacy["mentioned_user_ids"]
        with self.app.state.db.transaction():
            self.app.state.db.put("wb_posts", legacy["id"], legacy)
        replay = self._req("POST", f"/api/sessions/{rm['id']}/posts", self.owner, json={
            "content": legacy["content"], "flow": "direct", "agent_ids": [], "attachments": [],
            "client_id": "legacy-mention",
        })
        self.assertEqual(replay.json()["mentioned_user_ids"], [])

        # 3. WS mention push + client_id idempotency (no duplicate push) + secret redaction in preview
        with self.client.websocket_connect(
            ORIGIN.replace("https:", "wss:") + "/ws/user",
            headers={"Cookie": f"rt_session={self.ming['cookie']}", "Origin": ORIGIN},
        ) as ws:
            hello = ws.receive_json()
            self.assertEqual(hello["type"], "hello")

            payload = {
                "content": "@小明 请检查 secret-key-9999 是否泄露",
                "flow": "direct",
                "agent_ids": [],
                "attachments": [],
                "client_id": "cid-mention-1",
            }
            p_first = self._req("POST", f"/api/sessions/{rm['id']}/posts", self.owner, json=payload)
            self.assertEqual(p_first.status_code, 201, p_first.text)
            ev = ws.receive_json()
            self.assertEqual(ev["type"], "mention")
            self.assertEqual(ev["session_id"], rm["id"])
            self.assertEqual(ev["post_id"], p_first.json()["id"])
            self.assertEqual(ev["author_id"], self.owner["id"])
            self.assertEqual(ev["author_name"], "房主")
            self.assertEqual(ev["mentioned_user_ids"], [self.ming["id"]])
            self.assertNotIn("secret-key-9999", ev["preview"])
            self.assertIn("[已隐藏]", ev["preview"])

            # Resend with same client_id -> returns existing post and does NOT push a second mention
            p_dup = self._req("POST", f"/api/sessions/{rm['id']}/posts", self.owner, json=payload)
            self.assertEqual(p_dup.status_code, 201)
            self.assertEqual(p_dup.json()["id"], p_first.json()["id"])

            # Send a second distinct post mentioning ming to confirm the next WS event is the new post, not a dup
            p_next = self._req("POST", f"/api/sessions/{rm['id']}/posts", self.owner, json={
                "content": "@小明 第二条",
                "flow": "direct",
                "agent_ids": [],
                "attachments": [],
                "client_id": "cid-mention-2",
            })
            self.assertEqual(p_next.status_code, 201)
            ev2 = ws.receive_json()
            self.assertEqual(ev2["type"], "mention")
            self.assertEqual(ev2["post_id"], p_next.json()["id"])

    def test_private_post_does_not_push_mention(self):
        rm, _ = self._room(self.owner, guests=(self.ming,))
        # Upload a private (shared=false) file
        up = self._req(
            "POST",
            f"/api/sessions/{rm['id']}/files",
            self.owner,
            files={"file": ("secret.txt", b"hello private", "text/plain")},
            data={"shared": "false"},
        )
        self.assertEqual(up.status_code, 201, up.text)
        file_id = up.json()["id"]

        with self.client.websocket_connect(
            ORIGIN.replace("https:", "wss:") + "/ws/user",
            headers={"Cookie": f"rt_session={self.ming['cookie']}", "Origin": ORIGIN},
        ) as ws:
            hello = ws.receive_json()
            self.assertEqual(hello["type"], "hello")

            # Private post mentioning @小明 -> should NOT notify ming
            p_priv = self._req("POST", f"/api/sessions/{rm['id']}/posts", self.owner, json={
                "content": "@小明 私有附件测试",
                "flow": "direct",
                "agent_ids": [],
                "attachments": [{"file_id": file_id, "agent_ids": []}],
            })
            self.assertEqual(p_priv.status_code, 201, p_priv.text)

            # Follow with a public post mentioning @小明 -> first event received must be the public one
            p_pub = self._req("POST", f"/api/sessions/{rm['id']}/posts", self.owner, json={
                "content": "@小明 公开消息",
                "flow": "direct",
                "agent_ids": [],
                "attachments": [],
            })
            self.assertEqual(p_pub.status_code, 201, p_pub.text)
            ev = ws.receive_json()
            self.assertEqual(ev["type"], "mention")
            self.assertEqual(ev["post_id"], p_pub.json()["id"])
