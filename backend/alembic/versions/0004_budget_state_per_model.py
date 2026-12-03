"""budget_state.model: a daily quota can block one model instead of the whole provider (#51).

Gemini's free-tier daily quotas are per model, and so are Groq's. `model = ''` keeps the old
meaning (the whole provider: per-project quota, credit, monthly spend), so existing rows stay
valid; a named model is blocked on its own. The primary key becomes (provider, model).

Revision ID: 0004
Revises: 0003
"""

from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE budget_state ADD COLUMN model text NOT NULL DEFAULT ''")
    op.execute("ALTER TABLE budget_state DROP CONSTRAINT budget_state_pkey")
    op.execute("ALTER TABLE budget_state ADD PRIMARY KEY (provider, model)")


def downgrade() -> None:
    # A per-model block has no meaning before 0004: dropped, not widened to the provider.
    op.execute("DELETE FROM budget_state WHERE model <> ''")
    op.execute("ALTER TABLE budget_state DROP CONSTRAINT budget_state_pkey")
    op.execute("ALTER TABLE budget_state DROP COLUMN model")
    op.execute("ALTER TABLE budget_state ADD PRIMARY KEY (provider)")
