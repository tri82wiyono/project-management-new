from sqlalchemy import text

from app.database import engine


def ensure_schema() -> None:
    """Lightweight schema patches for local development containers."""
    statements = [
        "ALTER TABLE projects ADD COLUMN IF NOT EXISTS pic VARCHAR(500) DEFAULT ''",
        "ALTER TABLE projects ALTER COLUMN pic TYPE VARCHAR(500)",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash VARCHAR(255)",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN DEFAULT FALSE",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN DEFAULT FALSE",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret VARCHAR(64)",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_backup_codes JSONB",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_count INTEGER DEFAULT 0",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ",
        "CREATE INDEX IF NOT EXISTS ix_users_last_active_at ON users(last_active_at)",
        """
        UPDATE projects SET pic = 'Farah Nabila'
        WHERE (pic IS NULL OR pic = '') AND name = 'Payment Platform'
        """,
        """
        UPDATE projects SET pic = 'Maya Anggraini'
        WHERE (pic IS NULL OR pic = '') AND name = 'Client Portal'
        """,
        """
        UPDATE projects SET pic = 'Hana Salsabila'
        WHERE (pic IS NULL OR pic = '') AND name = 'Compliance Upgrade'
        """,
        """
        UPDATE projects SET pic = 'Luthfi Hakim'
        WHERE (pic IS NULL OR pic = '') AND name = 'Mobile Banking App'
        """,
        """
        UPDATE projects SET pic = 'Project Manager'
        WHERE pic IS NULL OR pic = ''
        """,
    ]
    migrate_status_sql = """
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1
        FROM pg_enum e
        JOIN pg_type t ON t.oid = e.enumtypid
        WHERE t.typname = 'project_status' AND e.enumlabel = 'planning'
      ) THEN
        ALTER TABLE projects ALTER COLUMN status DROP DEFAULT;
        ALTER TABLE projects
          ALTER COLUMN status TYPE VARCHAR(40) USING status::text;
        UPDATE projects SET status = CASE status
          WHEN 'planning' THEN 'backlog'
          WHEN 'active' THEN 'dev'
          WHEN 'on_hold' THEN 'sit'
          WHEN 'completed' THEN 'release'
          ELSE status
        END;
        DROP TYPE project_status;
        CREATE TYPE project_status AS ENUM (
          'backlog', 'dev', 'sit', 'uat', 'to', 'izin', 'release'
        );
        ALTER TABLE projects
          ALTER COLUMN status TYPE project_status
          USING status::project_status;
        ALTER TABLE projects
          ALTER COLUMN status SET DEFAULT 'backlog'::project_status;
      END IF;
    END $$;
    """
    task_assignees_sql = """
    CREATE TABLE IF NOT EXISTS task_assignees (
      id SERIAL PRIMARY KEY,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      CONSTRAINT uq_task_assignees_task_user UNIQUE (task_id, user_id)
    );
    """
    migrate_task_assignees_sql = """
    INSERT INTO task_assignees (task_id, user_id)
    SELECT t.id, t.assignee_id
    FROM tasks t
    WHERE t.assignee_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM task_assignees ta
        WHERE ta.task_id = t.id AND ta.user_id = t.assignee_id
      );
    """
    # Keep legacy assignee_id aligned with first multi-assignee row when missing.
    sync_primary_assignee_sql = """
    UPDATE tasks t
    SET assignee_id = sub.user_id
    FROM (
      SELECT DISTINCT ON (task_id) task_id, user_id
      FROM task_assignees
      ORDER BY task_id, id ASC
    ) AS sub
    WHERE t.id = sub.task_id
      AND t.assignee_id IS NULL;
    """
    user_devices_sql = """
    CREATE TABLE IF NOT EXISTS user_devices (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_token_hash VARCHAR(64) NOT NULL UNIQUE,
      device_label VARCHAR(160) DEFAULT 'Browser',
      user_agent VARCHAR(500) DEFAULT '',
      browser_name VARCHAR(80) DEFAULT '',
      os_name VARCHAR(80) DEFAULT '',
      ip_address VARCHAR(64),
      is_trusted BOOLEAN DEFAULT FALSE,
      confirm_token_hash VARCHAR(64),
      confirm_expires_at TIMESTAMPTZ,
      last_seen_at TIMESTAMPTZ,
      trusted_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ix_user_devices_user_id ON user_devices(user_id);
    CREATE INDEX IF NOT EXISTS ix_user_devices_confirm_token_hash ON user_devices(confirm_token_hash);
    """
    task_notes_sql = """
    CREATE TABLE IF NOT EXISTS task_notes (
      id SERIAL PRIMARY KEY,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      kind VARCHAR(20) DEFAULT 'problem',
      author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ix_task_notes_task_id ON task_notes(task_id);
    """
    smtp_profiles_sql = """
    ALTER TABLE smtp_settings ADD COLUMN IF NOT EXISTS provider VARCHAR(40) DEFAULT 'zimbra';
    ALTER TABLE smtp_settings ADD COLUMN IF NOT EXISTS label VARCHAR(80) DEFAULT 'Zimbra';
    ALTER TABLE smtp_settings ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT FALSE;
    UPDATE smtp_settings
    SET provider = CASE
          WHEN lower(coalesce(host, '')) LIKE '%gmail%' THEN 'gmail'
          ELSE 'zimbra'
        END,
        label = CASE
          WHEN lower(coalesce(host, '')) LIKE '%gmail%' THEN 'Gmail'
          ELSE 'Zimbra'
        END
    WHERE provider IS NULL OR provider = '';
    UPDATE smtp_settings SET is_active = TRUE
    WHERE id = (SELECT id FROM smtp_settings ORDER BY id ASC LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM smtp_settings WHERE is_active = TRUE);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_smtp_settings_provider ON smtp_settings (provider);
    """
    audit_logs_sql = """
    CREATE TABLE IF NOT EXISTS audit_logs (
      id SERIAL PRIMARY KEY,
      action VARCHAR(60) NOT NULL,
      success BOOLEAN DEFAULT TRUE,
      actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      actor_name VARCHAR(120) DEFAULT '',
      actor_email VARCHAR(180) DEFAULT '',
      target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      target_name VARCHAR(120) DEFAULT '',
      target_email VARCHAR(180) DEFAULT '',
      message VARCHAR(500) DEFAULT '',
      ip_address VARCHAR(64),
      user_agent VARCHAR(500) DEFAULT '',
      meta JSONB,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ix_audit_logs_action ON audit_logs(action);
    CREATE INDEX IF NOT EXISTS ix_audit_logs_success ON audit_logs(success);
    CREATE INDEX IF NOT EXISTS ix_audit_logs_created_at ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS ix_audit_logs_target_email ON audit_logs(target_email);
    CREATE INDEX IF NOT EXISTS ix_audit_logs_actor_user_id ON audit_logs(actor_user_id);
    CREATE INDEX IF NOT EXISTS ix_audit_logs_target_user_id ON audit_logs(target_user_id);
    """
    security_settings_sql = """
    CREATE TABLE IF NOT EXISTS security_settings (
      id SERIAL PRIMARY KEY,
      max_failed_logins INTEGER DEFAULT 6,
      lockout_minutes INTEGER DEFAULT 30,
      session_timeout_minutes INTEGER DEFAULT 480,
      device_detection_enabled BOOLEAN DEFAULT TRUE,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    ALTER TABLE security_settings
      ADD COLUMN IF NOT EXISTS device_detection_enabled BOOLEAN DEFAULT TRUE;
    UPDATE security_settings
      SET device_detection_enabled = TRUE
      WHERE device_detection_enabled IS NULL;
    ALTER TABLE security_settings
      ADD COLUMN IF NOT EXISTS mobile_api_enabled BOOLEAN DEFAULT TRUE;
    ALTER TABLE security_settings
      ADD COLUMN IF NOT EXISTS jwt_access_ttl_minutes INTEGER DEFAULT 30;
    ALTER TABLE security_settings
      ADD COLUMN IF NOT EXISTS jwt_refresh_ttl_days INTEGER DEFAULT 30;
    UPDATE security_settings
      SET mobile_api_enabled = COALESCE(mobile_api_enabled, TRUE),
          jwt_access_ttl_minutes = COALESCE(jwt_access_ttl_minutes, 30),
          jwt_refresh_ttl_days = COALESCE(jwt_refresh_ttl_days, 30);
    """
    project_documents_sql = """
    CREATE TABLE IF NOT EXISTS project_documents (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind VARCHAR(20) DEFAULT 'file',
      original_name VARCHAR(255) NOT NULL,
      stored_name VARCHAR(255),
      external_url VARCHAR(2000),
      content_type VARCHAR(120) DEFAULT 'application/octet-stream',
      size_bytes INTEGER DEFAULT 0,
      uploaded_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ix_project_documents_project_id ON project_documents(project_id);
    ALTER TABLE project_documents ADD COLUMN IF NOT EXISTS kind VARCHAR(20) DEFAULT 'file';
    ALTER TABLE project_documents ADD COLUMN IF NOT EXISTS external_url VARCHAR(2000);
    ALTER TABLE project_documents ALTER COLUMN stored_name DROP NOT NULL;
    UPDATE project_documents SET kind = 'file' WHERE kind IS NULL OR kind = '';
    """
    task_documents_sql = """
    CREATE TABLE IF NOT EXISTS task_documents (
      id SERIAL PRIMARY KEY,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      original_name VARCHAR(255) NOT NULL,
      stored_name VARCHAR(255) NOT NULL,
      content_type VARCHAR(120) DEFAULT 'application/octet-stream',
      size_bytes INTEGER DEFAULT 0,
      uploaded_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ix_task_documents_task_id ON task_documents(task_id);
    """
    tickets_sql = """
    DO $$ BEGIN
      CREATE TYPE ticket_record_type AS ENUM (
        'ticket_kendala', 'catatan_evaluasi', 'meeting_notes'
      );
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN
      CREATE TYPE ticket_priority AS ENUM ('low', 'medium', 'high', 'critical');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN
      CREATE TYPE ticket_environment AS ENUM (
        'development', 'sit', 'uat', 'production', 'other'
      );
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN
      CREATE TYPE ticket_status AS ENUM ('open', 'in_progress', 'done', 'closed');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;

    CREATE TABLE IF NOT EXISTS tickets (
      id SERIAL PRIMARY KEY,
      ticket_number VARCHAR(40),
      record_type ticket_record_type DEFAULT 'ticket_kendala',
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      module_name VARCHAR(200) DEFAULT '',
      title VARCHAR(220) NOT NULL,
      description TEXT,
      priority ticket_priority DEFAULT 'medium',
      environment ticket_environment DEFAULT 'development',
      follow_up_target DATE,
      status ticket_status DEFAULT 'open',
      created_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    ALTER TABLE tickets ADD COLUMN IF NOT EXISTS ticket_number VARCHAR(40);
    UPDATE tickets
      SET ticket_number = 'TKT-' || TO_CHAR(COALESCE(created_at, NOW()), 'YYYY') || '-' || LPAD(id::text, 5, '0')
      WHERE ticket_number IS NULL OR ticket_number = '';
    CREATE UNIQUE INDEX IF NOT EXISTS uq_tickets_ticket_number ON tickets(ticket_number);
    CREATE INDEX IF NOT EXISTS ix_tickets_ticket_number ON tickets(ticket_number);
    CREATE INDEX IF NOT EXISTS ix_tickets_project_id ON tickets(project_id);
    CREATE INDEX IF NOT EXISTS ix_tickets_record_type ON tickets(record_type);
    CREATE INDEX IF NOT EXISTS ix_tickets_status ON tickets(status);
    -- Allow Aplikasi "Other" without linking to a project row.
    ALTER TABLE tickets ALTER COLUMN project_id DROP NOT NULL;

    CREATE TABLE IF NOT EXISTS ticket_pics (
      id SERIAL PRIMARY KEY,
      ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      CONSTRAINT uq_ticket_pics_ticket_user UNIQUE (ticket_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS ix_ticket_pics_ticket_id ON ticket_pics(ticket_id);
    CREATE INDEX IF NOT EXISTS ix_ticket_pics_user_id ON ticket_pics(user_id);

    CREATE TABLE IF NOT EXISTS ticket_attachments (
      id SERIAL PRIMARY KEY,
      ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      original_name VARCHAR(255) NOT NULL,
      stored_name VARCHAR(255) NOT NULL,
      content_type VARCHAR(120) DEFAULT 'application/octet-stream',
      size_bytes INTEGER DEFAULT 0,
      uploaded_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ix_ticket_attachments_ticket_id ON ticket_attachments(ticket_id);

    CREATE TABLE IF NOT EXISTS ticket_events (
      id SERIAL PRIMARY KEY,
      ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      event_type VARCHAR(40) NOT NULL DEFAULT 'status_change',
      from_status VARCHAR(40),
      to_status VARCHAR(40),
      note TEXT DEFAULT '',
      actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ix_ticket_events_ticket_id ON ticket_events(ticket_id);
    CREATE INDEX IF NOT EXISTS ix_ticket_events_created_at ON ticket_events(created_at);
    CREATE INDEX IF NOT EXISTS ix_ticket_events_event_type ON ticket_events(event_type);
    CREATE INDEX IF NOT EXISTS ix_ticket_events_actor_user_id ON ticket_events(actor_user_id);

    -- Backfill created events for existing tickets that have no history yet.
    INSERT INTO ticket_events (ticket_id, event_type, from_status, to_status, note, actor_user_id, created_at)
    SELECT t.id, 'created', NULL, t.status::text, 'Tiket dibuat', t.created_by_id, COALESCE(t.created_at, NOW())
    FROM tickets t
    WHERE NOT EXISTS (SELECT 1 FROM ticket_events e WHERE e.ticket_id = t.id);

    ALTER TABLE ticket_attachments
      ADD COLUMN IF NOT EXISTS event_id INTEGER REFERENCES ticket_events(id) ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS ix_ticket_attachments_event_id ON ticket_attachments(event_id);

    ALTER TABLE tickets
      ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS ix_tickets_closed_at ON tickets(closed_at);

    -- Backfill closed_at from the first close event, else updated_at for already-closed tickets.
    UPDATE tickets t
    SET closed_at = e.closed_at
    FROM (
      SELECT ticket_id, MIN(created_at) AS closed_at
      FROM ticket_events
      WHERE to_status = 'closed'
      GROUP BY ticket_id
    ) e
    WHERE t.id = e.ticket_id
      AND t.closed_at IS NULL;

    UPDATE tickets
    SET closed_at = COALESCE(updated_at, created_at, NOW())
    WHERE status = 'closed'
      AND closed_at IS NULL;
    """
    organization_sql = """
    CREATE TABLE IF NOT EXISTS divisions (
      id SERIAL PRIMARY KEY,
      code VARCHAR(40) NOT NULL UNIQUE,
      name VARCHAR(160) NOT NULL,
      description VARCHAR(500) DEFAULT '',
      is_active BOOLEAN DEFAULT TRUE,
      leader_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ix_divisions_leader_user_id ON divisions(leader_user_id);
    CREATE INDEX IF NOT EXISTS ix_divisions_is_active ON divisions(is_active);

    CREATE TABLE IF NOT EXISTS bidangs (
      id SERIAL PRIMARY KEY,
      division_id INTEGER NOT NULL REFERENCES divisions(id) ON DELETE RESTRICT,
      code VARCHAR(40) NOT NULL,
      name VARCHAR(160) NOT NULL,
      description VARCHAR(500) DEFAULT '',
      is_active BOOLEAN DEFAULT TRUE,
      leader_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      CONSTRAINT uq_bidangs_division_code UNIQUE (division_id, code)
    );
    CREATE INDEX IF NOT EXISTS ix_bidangs_division_id ON bidangs(division_id);
    CREATE INDEX IF NOT EXISTS ix_bidangs_leader_user_id ON bidangs(leader_user_id);
    CREATE INDEX IF NOT EXISTS ix_bidangs_is_active ON bidangs(is_active);
    """
    # Phase 2 — primary Bidang placement on users + immutable placement history.
    # Division is derived from bidangs.division_id (single source of truth).
    # Leadership (leader_user_id) remains independent of placement.
    user_placement_sql = """
    ALTER TABLE users ADD COLUMN IF NOT EXISTS primary_bidang_id INTEGER;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS placement_version INTEGER DEFAULT 0;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS placement_updated_at TIMESTAMPTZ;
    UPDATE users SET placement_version = 0 WHERE placement_version IS NULL;
    DO $$ BEGIN
      ALTER TABLE users
        ADD CONSTRAINT fk_users_primary_bidang
        FOREIGN KEY (primary_bidang_id) REFERENCES bidangs(id) ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
    CREATE INDEX IF NOT EXISTS ix_users_primary_bidang_id ON users(primary_bidang_id);

    CREATE TABLE IF NOT EXISTS user_placement_history (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action VARCHAR(40) NOT NULL,
      from_bidang_id INTEGER REFERENCES bidangs(id) ON DELETE SET NULL,
      to_bidang_id INTEGER REFERENCES bidangs(id) ON DELETE SET NULL,
      from_division_id INTEGER REFERENCES divisions(id) ON DELETE SET NULL,
      to_division_id INTEGER REFERENCES divisions(id) ON DELETE SET NULL,
      from_bidang_code VARCHAR(40) DEFAULT '',
      from_bidang_name VARCHAR(160) DEFAULT '',
      from_division_code VARCHAR(40) DEFAULT '',
      from_division_name VARCHAR(160) DEFAULT '',
      to_bidang_code VARCHAR(40) DEFAULT '',
      to_bidang_name VARCHAR(160) DEFAULT '',
      to_division_code VARCHAR(40) DEFAULT '',
      to_division_name VARCHAR(160) DEFAULT '',
      reason VARCHAR(500) DEFAULT '',
      actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      placement_version INTEGER DEFAULT 0,
      leadership_conflict_acknowledged BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ix_user_placement_history_user_id ON user_placement_history(user_id);
    CREATE INDEX IF NOT EXISTS ix_user_placement_history_action ON user_placement_history(action);
    CREATE INDEX IF NOT EXISTS ix_user_placement_history_created_at ON user_placement_history(created_at);
    CREATE INDEX IF NOT EXISTS ix_user_placement_history_actor_user_id ON user_placement_history(actor_user_id);
    """
    with engine.begin() as conn:
        for stmt in statements:
            conn.execute(text(stmt))
        conn.execute(text(migrate_status_sql))
        conn.execute(text(task_assignees_sql))
        conn.execute(text(migrate_task_assignees_sql))
        conn.execute(text(sync_primary_assignee_sql))
        conn.execute(text(user_devices_sql))
        conn.execute(text(task_notes_sql))
        conn.execute(text(smtp_profiles_sql))
        conn.execute(text(audit_logs_sql))
        conn.execute(text(security_settings_sql))
        conn.execute(text(project_documents_sql))
        conn.execute(text(task_documents_sql))
        conn.execute(text(tickets_sql))
        conn.execute(text(organization_sql))
        conn.execute(text(user_placement_sql))
        # Phase 4 — Project organizational ownership (additive; legacy rows remain unassigned).
        conn.execute(
            text(
                """
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS owner_type VARCHAR(20) DEFAULT 'unassigned';
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS owner_division_id INTEGER;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS owner_bidang_id INTEGER;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS ownership_classified_at TIMESTAMPTZ;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS ownership_classified_by_id INTEGER;
    UPDATE projects SET owner_type = 'unassigned' WHERE owner_type IS NULL OR owner_type = '';
    DO $$ BEGIN
      ALTER TABLE projects
        ADD CONSTRAINT fk_projects_owner_division
        FOREIGN KEY (owner_division_id) REFERENCES divisions(id) ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
    DO $$ BEGIN
      ALTER TABLE projects
        ADD CONSTRAINT fk_projects_owner_bidang
        FOREIGN KEY (owner_bidang_id) REFERENCES bidangs(id) ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
    DO $$ BEGIN
      ALTER TABLE projects
        ADD CONSTRAINT fk_projects_ownership_classified_by
        FOREIGN KEY (ownership_classified_by_id) REFERENCES users(id) ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
    CREATE INDEX IF NOT EXISTS ix_projects_owner_type ON projects(owner_type);
    CREATE INDEX IF NOT EXISTS ix_projects_owner_division_id ON projects(owner_division_id);
    CREATE INDEX IF NOT EXISTS ix_projects_owner_bidang_id ON projects(owner_bidang_id);
                """
            )
        )
        conn.execute(
            text(
                """
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS developed_by VARCHAR(40);
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS budget BIGINT;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS negotiation BIGINT;
    CREATE INDEX IF NOT EXISTS ix_projects_developed_by ON projects(developed_by);
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS work_type VARCHAR(40);
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS work_categories JSONB DEFAULT '[]'::jsonb;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS rbb_year INTEGER;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS rbb_program_ref VARCHAR(120);
    CREATE INDEX IF NOT EXISTS ix_projects_work_type ON projects(work_type);
    UPDATE projects SET work_categories = '[]'::jsonb WHERE work_categories IS NULL;
                """
            )
        )
        conn.execute(
            text(
                """
    CREATE TABLE IF NOT EXISTS project_discussion_messages (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT DEFAULT '',
      parent_id INTEGER REFERENCES project_discussion_messages(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      deleted_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS ix_project_discussion_messages_project_id
      ON project_discussion_messages(project_id);
    CREATE INDEX IF NOT EXISTS ix_project_discussion_messages_author_id
      ON project_discussion_messages(author_id);
    CREATE INDEX IF NOT EXISTS ix_project_discussion_messages_parent_id
      ON project_discussion_messages(parent_id);
    CREATE INDEX IF NOT EXISTS ix_project_discussion_messages_created_at
      ON project_discussion_messages(created_at);

    CREATE TABLE IF NOT EXISTS project_discussion_attachments (
      id SERIAL PRIMARY KEY,
      message_id INTEGER NOT NULL REFERENCES project_discussion_messages(id) ON DELETE CASCADE,
      kind VARCHAR(20) DEFAULT 'file',
      original_name VARCHAR(255) NOT NULL,
      stored_name VARCHAR(255) NOT NULL,
      content_type VARCHAR(120) DEFAULT 'application/octet-stream',
      size_bytes INTEGER DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ix_project_discussion_attachments_message_id
      ON project_discussion_attachments(message_id);

    CREATE TABLE IF NOT EXISTS project_discussion_reactions (
      id SERIAL PRIMARY KEY,
      message_id INTEGER NOT NULL REFERENCES project_discussion_messages(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      emoji VARCHAR(16) NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      CONSTRAINT uq_discussion_reaction UNIQUE (message_id, user_id, emoji)
    );
    CREATE INDEX IF NOT EXISTS ix_project_discussion_reactions_message_id
      ON project_discussion_reactions(message_id);
    CREATE INDEX IF NOT EXISTS ix_project_discussion_reactions_user_id
      ON project_discussion_reactions(user_id);

    CREATE TABLE IF NOT EXISTS project_discussion_mentions (
      id SERIAL PRIMARY KEY,
      message_id INTEGER NOT NULL REFERENCES project_discussion_messages(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      read_at TIMESTAMPTZ,
      CONSTRAINT uq_discussion_mention UNIQUE (message_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS ix_project_discussion_mentions_message_id
      ON project_discussion_mentions(message_id);
    CREATE INDEX IF NOT EXISTS ix_project_discussion_mentions_user_id
      ON project_discussion_mentions(user_id);
    ALTER TABLE project_discussion_mentions
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
    ALTER TABLE project_discussion_mentions
      ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS ix_project_discussion_mentions_created_at
      ON project_discussion_mentions(created_at);
    CREATE INDEX IF NOT EXISTS ix_project_discussion_mentions_read_at
      ON project_discussion_mentions(read_at);
                """
            )
        )
        conn.execute(
            text(
                """
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'sprint_status') THEN
        CREATE TYPE sprint_status AS ENUM ('planned', 'active', 'done');
      END IF;
    END $$;

    CREATE TABLE IF NOT EXISTS sprints (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name VARCHAR(160) NOT NULL,
      goal TEXT,
      status sprint_status DEFAULT 'planned',
      start_date DATE NOT NULL,
      end_date DATE NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ix_sprints_project_id ON sprints(project_id);

    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS sprint_id INTEGER;
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_tasks_sprint_id'
      ) THEN
        ALTER TABLE tasks
          ADD CONSTRAINT fk_tasks_sprint_id
          FOREIGN KEY (sprint_id) REFERENCES sprints(id) ON DELETE SET NULL;
      END IF;
    END $$;
    CREATE INDEX IF NOT EXISTS ix_tasks_sprint_id ON tasks(sprint_id);
                """
            )
        )
        conn.execute(
            text(
                """
    -- Speed up project list / workspace / classification filters
    CREATE INDEX IF NOT EXISTS ix_projects_status ON projects(status);
    CREATE INDEX IF NOT EXISTS ix_projects_name ON projects(name);
    CREATE INDEX IF NOT EXISTS ix_projects_owner_type_bidang
      ON projects(owner_type, owner_bidang_id);
    CREATE INDEX IF NOT EXISTS ix_projects_owner_type_division
      ON projects(owner_type, owner_division_id);
    -- create_all may have created work_categories as json; GIN needs jsonb
    ALTER TABLE projects
      ALTER COLUMN work_categories TYPE JSONB
      USING COALESCE(work_categories::jsonb, '[]'::jsonb);
    ALTER TABLE projects
      ALTER COLUMN work_categories SET DEFAULT '[]'::jsonb;
    CREATE INDEX IF NOT EXISTS ix_projects_work_categories_gin
      ON projects USING GIN (work_categories);
    CREATE INDEX IF NOT EXISTS ix_team_members_user_id ON team_members(user_id);
    CREATE INDEX IF NOT EXISTS ix_team_members_project_id ON team_members(project_id);
                """
            )
        )
        conn.execute(
            text(
                """
    CREATE TABLE IF NOT EXISTS app_notifications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind VARCHAR(40) NOT NULL DEFAULT 'mention',
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      title VARCHAR(220) NOT NULL DEFAULT '',
      body_preview TEXT NOT NULL DEFAULT '',
      entity_type VARCHAR(40) NOT NULL DEFAULT '',
      entity_id INTEGER NOT NULL DEFAULT 0,
      open_url VARCHAR(500) NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      read_at TIMESTAMPTZ,
      CONSTRAINT uq_app_notification_target
        UNIQUE (user_id, kind, entity_type, entity_id)
    );
    CREATE INDEX IF NOT EXISTS ix_app_notifications_user_id ON app_notifications(user_id);
    CREATE INDEX IF NOT EXISTS ix_app_notifications_kind ON app_notifications(kind);
    CREATE INDEX IF NOT EXISTS ix_app_notifications_project_id ON app_notifications(project_id);
    CREATE INDEX IF NOT EXISTS ix_app_notifications_actor_id ON app_notifications(actor_id);
    CREATE INDEX IF NOT EXISTS ix_app_notifications_created_at ON app_notifications(created_at);
    CREATE INDEX IF NOT EXISTS ix_app_notifications_read_at ON app_notifications(read_at);
    CREATE INDEX IF NOT EXISTS ix_app_notifications_user_unread
      ON app_notifications(user_id, read_at);

    -- Backfill mention notifications from existing discussion mentions (once).
    INSERT INTO app_notifications (
      user_id, kind, project_id, actor_id, title, body_preview,
      entity_type, entity_id, open_url, created_at, read_at
    )
    SELECT
      m.user_id,
      'mention',
      msg.project_id,
      msg.author_id,
      COALESCE('Mention di ' || p.name, 'Mention'),
      LEFT(COALESCE(msg.body, ''), 140),
      'discussion_message',
      m.message_id,
      '/chat?project_id=' || msg.project_id || '&focus_msg=' || m.message_id
        || '&notif_kind=mention',
      COALESCE(m.created_at, msg.created_at, NOW()),
      m.read_at
    FROM project_discussion_mentions m
    JOIN project_discussion_messages msg ON msg.id = m.message_id
    LEFT JOIN projects p ON p.id = msg.project_id
    WHERE msg.deleted_at IS NULL
    ON CONFLICT ON CONSTRAINT uq_app_notification_target DO NOTHING;
                """
            )
        )
        conn.execute(
            text(
                """
    CREATE TABLE IF NOT EXISTS contract_ew_viewers (
      id SERIAL PRIMARY KEY,
      division_id INTEGER NOT NULL REFERENCES divisions(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      CONSTRAINT uq_contract_ew_viewers_division_user UNIQUE (division_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS ix_contract_ew_viewers_division_id ON contract_ew_viewers(division_id);
    CREATE INDEX IF NOT EXISTS ix_contract_ew_viewers_user_id ON contract_ew_viewers(user_id);

    CREATE TABLE IF NOT EXISTS mobile_refresh_tokens (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      jti VARCHAR(64) NOT NULL UNIQUE,
      token_hash VARCHAR(64) NOT NULL UNIQUE,
      device_label VARCHAR(160) DEFAULT 'Android',
      user_agent VARCHAR(500) DEFAULT '',
      expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ix_mobile_refresh_tokens_user_id ON mobile_refresh_tokens(user_id);
    CREATE INDEX IF NOT EXISTS ix_mobile_refresh_tokens_jti ON mobile_refresh_tokens(jti);
    CREATE INDEX IF NOT EXISTS ix_mobile_refresh_tokens_token_hash ON mobile_refresh_tokens(token_hash);
    CREATE INDEX IF NOT EXISTS ix_mobile_refresh_tokens_expires_at ON mobile_refresh_tokens(expires_at);
    CREATE INDEX IF NOT EXISTS ix_mobile_refresh_tokens_revoked_at ON mobile_refresh_tokens(revoked_at);
                """
            )
        )
        conn.execute(
            text(
                """
    CREATE TABLE IF NOT EXISTS system_parameter_options (
      id SERIAL PRIMARY KEY,
      group_key VARCHAR(60) NOT NULL,
      value VARCHAR(80) NOT NULL,
      label VARCHAR(160) NOT NULL,
      sort_order INTEGER DEFAULT 0,
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      CONSTRAINT uq_system_parameter_group_value UNIQUE (group_key, value)
    );
    CREATE INDEX IF NOT EXISTS ix_system_parameter_options_group_key
      ON system_parameter_options(group_key);

    INSERT INTO system_parameter_options (group_key, value, label, sort_order, is_active)
    SELECT v.group_key, v.value, v.label, v.sort_order, TRUE
    FROM (
      VALUES
        ('work_type', 'new_development', 'New Development', 0),
        ('work_type', 'enhancement', 'Enhancement', 1),
        ('work_type', 'bug_fix', 'Bug Fix', 2),
        ('work_type', 'maintenance', 'Maintenance', 3),
        ('work_type', 'infrastructure', 'Infrastructure', 4),
        ('work_type', 'security', 'Security', 5),
        ('work_type', 'non_development', 'Non Development', 6)
    ) AS v(group_key, value, label, sort_order)
    WHERE NOT EXISTS (
      SELECT 1 FROM system_parameter_options s WHERE s.group_key = 'work_type'
    );

    ALTER TABLE app_identity ADD COLUMN IF NOT EXISTS sidebar_nav_tree JSONB;

    CREATE TABLE IF NOT EXISTS sidebar_menus (
      id SERIAL PRIMARY KEY,
      key VARCHAR(80) NOT NULL UNIQUE,
      label VARCHAR(120) NOT NULL,
      icon_key VARCHAR(80) DEFAULT '',
      href VARCHAR(255) DEFAULT '',
      permissions JSONB,
      audience_levels JSONB,
      parent_key VARCHAR(80),
      sort_order INTEGER DEFAULT 0,
      is_active BOOLEAN DEFAULT TRUE,
      is_system BOOLEAN DEFAULT FALSE,
      gate VARCHAR(40),
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    ALTER TABLE sidebar_menus ADD COLUMN IF NOT EXISTS audience_levels JSONB;
    CREATE INDEX IF NOT EXISTS ix_sidebar_menus_key ON sidebar_menus(key);
    CREATE INDEX IF NOT EXISTS ix_sidebar_menus_parent_key ON sidebar_menus(parent_key);
    CREATE INDEX IF NOT EXISTS ix_sidebar_menus_sort_order ON sidebar_menus(sort_order);

    -- Task: global activity (category) + TI delivery stage (ti_stage)
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS ti_stage VARCHAR(40);
    CREATE INDEX IF NOT EXISTS ix_tasks_ti_stage ON tasks(ti_stage);
    UPDATE tasks
       SET ti_stage = CASE
         WHEN lower(trim(category)) IN ('backlog','dev','sit','uat','to','izin','release')
           THEN initcap(lower(trim(category)))
         WHEN lower(trim(category)) IN ('izin release','izin/release') THEN 'Izin'
         ELSE ti_stage
       END
     WHERE ti_stage IS NULL
       AND (
         lower(trim(category)) IN ('backlog','dev','sit','uat','to','izin','release')
         OR lower(trim(category)) IN ('izin release','izin/release')
       );
    -- initcap makes 'uat'→'Uat'; fix known acronyms
    UPDATE tasks SET ti_stage = 'UAT' WHERE ti_stage IN ('Uat', 'uat');
    UPDATE tasks SET ti_stage = 'SIT' WHERE ti_stage IN ('Sit', 'sit');
    UPDATE tasks SET ti_stage = 'TO' WHERE ti_stage IN ('To', 'to');
    UPDATE tasks SET ti_stage = 'Backlog' WHERE lower(ti_stage) = 'backlog';
    UPDATE tasks SET ti_stage = 'Dev' WHERE lower(ti_stage) = 'dev';
    UPDATE tasks SET ti_stage = 'Izin' WHERE lower(ti_stage) = 'izin';
    UPDATE tasks SET ti_stage = 'Release' WHERE lower(ti_stage) = 'release';
    UPDATE tasks
       SET category = 'Implementasi'
     WHERE lower(trim(category)) IN (
       'backlog','dev','sit','uat','to','izin','release','izin release','izin/release','general',''
     );

    CREATE TABLE IF NOT EXISTS task_note_attachments (
      id SERIAL PRIMARY KEY,
      note_id INTEGER NOT NULL REFERENCES task_notes(id) ON DELETE CASCADE,
      original_name VARCHAR(255) NOT NULL,
      stored_name VARCHAR(255) NOT NULL,
      content_type VARCHAR(120) DEFAULT 'application/octet-stream',
      size_bytes INTEGER DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ix_task_note_attachments_note_id
      ON task_note_attachments(note_id);
                """
            )
        )
