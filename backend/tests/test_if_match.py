"""If-Match parsing for the decision endpoint (weak tags compare as their strong form): pure."""

from uuid import UUID

import pytest

from app.api.proposals import parse_if_match
from app.review.store import proposal_etag

ETAG = '"5f0c7e9a-0000-4000-8000-000000000001.3"'


@pytest.mark.parametrize("header", [None, "", "  ", " , ", "*", f"{ETAG}, *"])
def test_no_entity_tag_means_none(header: str | None) -> None:
    assert parse_if_match(header) is None


def test_a_list_of_tags_is_split_and_stripped() -> None:
    assert parse_if_match(f' "a" ,{ETAG}') == frozenset({'"a"', ETAG})


def test_a_weak_tag_counts_as_its_strong_form() -> None:
    # The hosting edge turns the ETag into W/"…" when it compresses the response.
    assert parse_if_match(f"W/{ETAG}") == frozenset({ETAG})
    assert parse_if_match(f"W/{ETAG}, {ETAG}") == frozenset({ETAG})
    assert parse_if_match(f' W/"a" , {ETAG}') == frozenset({'"a"', ETAG})


def test_a_weak_tag_of_another_version_still_differs() -> None:
    assert parse_if_match('W/"5f0c7e9a-0000-4000-8000-000000000001.2"') != frozenset({ETAG})


def test_the_etag_names_the_proposal_and_the_invoice_version() -> None:
    proposal = UUID("5f0c7e9a-0000-4000-8000-000000000001")
    assert proposal_etag(proposal, 3) == ETAG
    assert proposal_etag(proposal, 4) != ETAG
