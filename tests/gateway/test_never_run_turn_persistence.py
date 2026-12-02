"""A turn that never ran an agent still keeps the user's message in state.db (#161869).

The transcript writer defaults ``agent_persisted`` to "a session DB exists", so a failed result
that omits the flag reads as "the agent already flushed this turn" and the user row is written
with ``skip_db=True``. No agent ran on these paths, so nothing else writes it and the message is
lost. Each test drives the production path that builds the never-run result, then hands that
result to ``_hmwa_persist_turn_transcript`` with a session DB present."""
import asyncio
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from gateway.config import GatewayConfig, Platform
from gateway.platforms.event import MessageEvent
from gateway.session import SessionSource, SessionStore
from gateway.turn_context import TurnContext
from persistence.core.errors import AuthorityRefusal
from persistence_assembly import close_stores_under
from tests.fixtures.storage_read import transcript_rows

_TEXT = "summarize the release notes"


def _persist_never_run_turn(tmp_path, result):
    """Persist *result* as the gateway does after a failed turn; return the session's DB rows."""
    from gateway.run import GatewayRunner

    async def persist():
        store = SessionStore(tmp_path / "sessions", GatewayConfig())
        runner = object.__new__(GatewayRunner)
        runner.session_store = store
        runner._session_db = object()  # a session DB exists: the absent-key default is True

        async def noop(*args, **kwargs):
            return None

        runner._refresh_agent_cache_message_count = noop
        source = SessionSource(platform=Platform.TELEGRAM, chat_id="never-ran", user_id="u")
        entry = store.get_or_create_session(source)
        sid = entry.session_id
        await runner._hmwa_persist_turn_transcript(
            event=MessageEvent(text=_TEXT, source=source, message_id="m-1"),
            source=source, session_entry=entry, session_key=entry.session_key, agent_result=result,
            agent_messages=result.get("messages", []),
            prepared=runner._PreparedTurn([], "", _TEXT, None, None, None, sid, "owner"),
            response=result["final_response"], agent_failed_early=True, hidden_reasoning_incomplete=False,
            is_context_overflow_failure=False,
        )
        db = store._persistence_for_session_id(sid)
        rows = [(m["role"], m["content"]) for m in transcript_rows(db, sid) if m["role"] != "session_meta"]
        close_stores_under(db.scope.profile_dir)
        return rows

    return asyncio.run(persist())


def _turn_runner(platform):
    from gateway.run_turn_runner import TurnRunner

    runner = MagicMock()
    runner._session_db = object()
    ctx = TurnContext(
        source=SessionSource(platform=platform, chat_id="c", user_id="u"),
        message=_TEXT, history=[], session_id="sid", session_key="key", user_config={},
        AIAgent=MagicMock(), resolve_display_setting=lambda *_a: False, _run_still_current=lambda: True,
        _hooks_ref=SimpleNamespace(loaded_hooks=False),
    )
    return TurnRunner(runner, ctx)


def _assert_user_row_kept(rows):
    assert rows[:1] == [("user", _TEXT)], rows  # the request itself survives
    assert [role for role, _content in rows] == ["user", "assistant"], rows  # closed by the failed-turn boundary


def test_model_resolution_failure_keeps_the_user_message(tmp_path):
    turn = _turn_runner(Platform.TELEGRAM)
    turn._runner._resolve_session_agent_runtime.side_effect = RuntimeError("no provider configured")
    result = turn.run_sync()

    assert result["failed"] is True
    _assert_user_row_kept(_persist_never_run_turn(tmp_path, result))


def test_removed_working_folder_keeps_the_user_message(tmp_path):
    policy = SimpleNamespace(cwd=str(tmp_path / "removed-folder"))
    turn = _turn_runner(Platform.LOCAL)
    with patch("gateway.session_policy.policy_for_source", return_value=policy), \
         patch("gateway.session_authorities.active_authority", return_value=None):
        result = turn.run_sync()  # the real policy_scope refuses the missing folder

    assert result["failure_reason"] == "workspace_unavailable"
    _assert_user_row_kept(_persist_never_run_turn(tmp_path, result))


def test_changed_launch_key_keeps_the_user_message(tmp_path):
    refusal = AuthorityRefusal("launch_credentials_unavailable", field="providers.main.api_key", detail="changed")

    def refuse(*_args, **_kwargs):
        raise refusal

    turn = _turn_runner(Platform.LOCAL)
    with patch("gateway.session_policy.policy_for_source", return_value=SimpleNamespace(cwd=str(tmp_path))), \
         patch("gateway.session_policy.policy_scope", side_effect=refuse), \
         patch("gateway.session_authorities.active_authority", return_value=None):
        result = turn.run_sync()

    assert result["failure_reason"] == "launch_credentials_unavailable"
    _assert_user_row_kept(_persist_never_run_turn(tmp_path, result))

