import type { AuditJsonObject } from "@package/database";
import type { AuditEventDefinition, AuditPayload } from "./index.js";

/** Metadata recorded for a staff notification send; never recipients or text. */
export type NotificationSendAuditData = {
  /** Who the send targeted. */
  audience: "everyone" | "users";
  /** Notifications created by the send. */
  recipientCount: number;
  /** Send ID shared by every created notification. */
  sendId: string;
};

/** Registered notification audit events. */
export const notificationAudit = {
  sent: {
    action: "notifications.send.completed",
    targetType: "notifications.send",
    /**
     * Keeps the metadata on erasure, since it names no account.
     *
     * @param payload - Stored audit payload.
     * @returns The stored metadata.
     */
    redact: (payload: {
      /** Stored send metadata. */
      metadata?: AuditJsonObject | null;
    }): AuditPayload => ({
      metadata: payload.metadata ?? { redacted: true },
    }),
    /**
     * Stores the send metadata.
     *
     * @param data - Audience, recipient count, and send ID.
     * @returns Audit metadata payload.
     */
    serialize: (data: NotificationSendAuditData): AuditPayload => ({
      metadata: data,
    }),
  } satisfies AuditEventDefinition<NotificationSendAuditData>,
} as const;

/** Notification definitions registered by the shared audit service. */
export const notificationAuditEvents = Object.values(
  notificationAudit,
) as readonly AuditEventDefinition<never>[];
