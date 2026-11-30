"use client";

/**
 * Berseba: the number a send-only token (`whatsapp:send`) is pinned to.
 *
 * Its own component, rendered only while the scope is checked: the channel list is a query, and
 * the rest of the token screen (and its tests) must not depend on it. The server checks again that
 * the channel belongs to the organization (`app/api/v1/settings/api-tokens/route.ts`).
 */
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";

export function SendTokenChannelPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (channelSessionId: string) => void;
}) {
  const t = useT();
  const { data: sessions, isLoading } = useChannelSessions();

  return (
    <div className="space-y-2" data-testid="numero-do-token-de-envio">
      <Label>{t("Número de WhatsApp")}</Label>
      <Select value={value} onValueChange={onChange} disabled={isLoading}>
        <SelectTrigger aria-label={t("Número de WhatsApp")}>
          <SelectValue placeholder={t("Escolha o número")} />
        </SelectTrigger>
        <SelectContent>
          {(sessions ?? []).map((s) => (
            <SelectItem key={s.id} value={s.id}>
              {channelLabel(s, t) +
                (s.display_name && s.phone_number ? ` · ${s.phone_number}` : "") +
                (s.status !== "WORKING" ? t(" — desconectado") : "")}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        {t("O token só envia texto por este número. Ele não lê nem altera nada no CRM.")}
      </p>
    </div>
  );
}
