"""What the review store and the bank-change check share: the ETag, the note and the
two refusals that come before the state machine."""

from uuid import UUID

from app.agent.text import plain_text

NOTE_MAX = 2000


class ProposalNotFound(Exception):
    pass


class StaleProposal(Exception):
    """If-Match does not carry the proposal's current ETag."""


def proposal_etag(proposal_id: UUID, invoice_version: int) -> str:
    return f'"{proposal_id}.{invoice_version}"'


def clean_note(note: str | None) -> str | None:
    """The note as stored: plain text (the T8 rules for prose), None when blank."""
    if note is None:
        return None
    return plain_text(note, NOTE_MAX) or None
