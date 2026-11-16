"""Finding the API key: the file formats people actually save, and the order the locations are tried in."""

import logging

import pytest

from llm_api import keys
from llm_api.keys import read_key_file, resolve_api_key

KEY = "sk-ant-api03-Ab_cd-123"


@pytest.mark.parametrize(
    "content",
    [KEY, f"{KEY}\n", f"  {KEY}  \r\n", f"﻿{KEY}", f'ANTHROPIC_API_KEY="{KEY}"', f"# Anthropic key\n\n{KEY}\n", f"Anthropic API key: {KEY}", f"'{KEY}'"],
)
def test_key_file_formats(tmp_path, content):
    path = tmp_path / "APIKey.txt"
    path.write_text(content, encoding="utf-8")
    assert read_key_file(path) == KEY


@pytest.mark.parametrize("content,expected", [("proxy-key-1", "proxy-key-1"), ("KEY = 'proxy-key-2'", "proxy-key-2"), ("", None), ("  \n\n", None), ("# only a comment\n", None), ("# TOKEN=old\nproxy-key-3", "proxy-key-3")])
def test_other_key_formats_and_empty_files(tmp_path, content, expected):
    path = tmp_path / "APIKey.txt"
    path.write_text(content, encoding="utf-8")
    assert read_key_file(path) == expected


def test_a_commented_out_key_is_ignored(tmp_path):
    path = tmp_path / "APIKey.txt"
    path.write_text(f"# old, revoked: sk-ant-api03-OLDOLD\n{KEY}\n", encoding="utf-8")
    assert read_key_file(path) == KEY


def test_missing_or_unreadable_file_is_no_key(tmp_path, caplog):
    assert read_key_file(tmp_path / "missing.txt") is None
    assert read_key_file(tmp_path) is None  # a directory: reported, not raised
    assert str(tmp_path) in caplog.text


def test_locations_are_tried_in_order(tmp_path, monkeypatch):
    in_llm_api, at_root = tmp_path / "LLM_API" / "APIKey.txt", tmp_path / "APIKey.txt"
    in_llm_api.parent.mkdir()
    monkeypatch.setattr(keys, "DEFAULT_KEY_FILES", (in_llm_api, at_root))
    assert resolve_api_key() == (None, "nowhere")
    at_root.write_text("sk-ant-root")
    assert resolve_api_key() == ("sk-ant-root", str(at_root))
    in_llm_api.write_text("sk-ant-llm-api")
    assert resolve_api_key() == ("sk-ant-llm-api", str(in_llm_api))


def test_the_environment_key_wins_over_the_local_key_files(tmp_path, monkeypatch):
    local = tmp_path / "APIKey.txt"
    local.write_text("sk-ant-local")
    monkeypatch.setattr(keys, "DEFAULT_KEY_FILES", (local,))
    assert resolve_api_key(env_key="sk-ant-env") == ("sk-ant-env", "the ANTHROPIC_API_KEY setting")


def test_an_explicit_key_file_replaces_the_default_locations(tmp_path, monkeypatch, caplog):
    default = tmp_path / "APIKey.txt"
    default.write_text("sk-ant-default")
    monkeypatch.setattr(keys, "DEFAULT_KEY_FILES", (default,))
    other = tmp_path / "other.txt"
    other.write_text("sk-ant-other")
    assert resolve_api_key(other) == ("sk-ant-other", str(other))
    missing = tmp_path / "missing.txt"
    assert resolve_api_key(missing) == (None, "nowhere")  # no silent fall back to the default file
    assert "does not exist" in caplog.text
    assert resolve_api_key(str(missing), env_key="sk-ant-env")[0] == "sk-ant-env"


def test_the_key_is_never_logged(tmp_path, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    path = tmp_path / "APIKey.txt"
    path.write_text(KEY)
    monkeypatch.setattr(keys, "DEFAULT_KEY_FILES", (path,))
    assert resolve_api_key()[0] == KEY
    resolve_api_key(tmp_path / "missing.txt", env_key=KEY)
    assert KEY not in caplog.text
