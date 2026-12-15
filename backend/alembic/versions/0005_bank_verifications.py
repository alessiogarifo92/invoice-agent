"""Bank change verification (#90): the vendor's callback phone and the calls logged.

`vendors` gets the number to call when an invoice asks for payment to an account that is
not the vendor's current one, so the reviewer never calls a number printed on the invoice.
Nullable: a vendor without one cannot be verified by phone, and Approve stays held.

`bank_verifications` is append-only for the app (INSERT/SELECT, scripts/create_app_role.py):
one row per call, each also an audit event in the hash chain.

Revision ID: 0005
Revises: 0004
"""

from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None

OUTCOMES = "('confirmed', 'denied', 'no_answer')"


def upgrade() -> None:
    op.execute("ALTER TABLE vendors ADD COLUMN phone text")
    op.execute("ALTER TABLE vendors ADD COLUMN phone_label text")
    op.execute("ALTER TABLE vendors ADD COLUMN phone_since date")
    op.execute(
        f"""
        CREATE TABLE bank_verifications (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            invoice_id uuid NOT NULL REFERENCES invoices (id),
            proposal_id uuid NOT NULL REFERENCES proposals (id),
            vendor_id text NOT NULL REFERENCES vendors (id),
            -- The account the invoice asks for, and the record number that was called.
            iban text NOT NULL,
            phone text NOT NULL,
            outcome text NOT NULL
                CONSTRAINT bank_verifications_outcome_check CHECK (outcome IN {OUTCOMES}),
            note text,
            actor text NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        "CREATE INDEX bank_verifications_proposal_id_idx ON bank_verifications (proposal_id)"
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS bank_verifications")
    op.execute("ALTER TABLE vendors DROP COLUMN phone_since")
    op.execute("ALTER TABLE vendors DROP COLUMN phone_label")
    op.execute("ALTER TABLE vendors DROP COLUMN phone")
