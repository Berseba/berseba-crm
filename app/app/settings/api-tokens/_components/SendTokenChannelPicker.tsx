"use client";

/**
 * Berseba: the number a send-only token (`whatsapp:send`) is pinned to, and how a pinned token
 * shows that number in the token list.
 *
 * Its own module: the channel list is a query, and the rest of the token screen (and its tests)
 * must not depend on it. Only channels that dial a phone number are offered
 * (`channelReachesPhone`): Telegram, the site chat and Instagram/Facebook carry messages but cannot
 * reach a number. The server checks the same thing, and that the channel belongs to the
 * organization (`app/api/v1/settings/api-tokens/route.ts`).
 */
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import {
  channelLabel,
  useChannelSessions,
  type ChannelSession,
} from "@/hooks/channels/useChannelSessions";
import { CHANNEL_SCOPE_PREFIX, channelReachesPhone } from "@/lib/api/token-channel-binding";

function numberLabel(s: ChannelSession, t: (texto: string) => string): string {
  return channelLabel(s, t) + (s.display_name && s.phone_number ? ` · ${s.phone_number}` : "");
}

export function SendTokenChannelPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (channelSessionId: string) => void;
}) {
  const t = useT();
  const { data: sessions, isLoading } = useChannelSessions();
  const numbers = (sessions ?? []).filter((s) => channelReachesPhone(s.provider));

  return (
    <div className="space-y-2" data-testid="numero-do-token-de-envio">
      <Label>{t("Número de WhatsApp")}</Label>
      <Select value={value} onValueChange={onChange} disabled={isLoading || numbers.length === 0}>
        <SelectTrigger aria-label={t("Número de WhatsApp")}>
          <SelectValue placeholder={t("Escolha o número")} />
        </SelectTrigger>
        <SelectContent>
          {numbers.map((s) => (
            <SelectItem key={s.id} value={s.id}>
              {numberLabel(s, t) + (s.status !== "WORKING" ? t(" — desconectado") : "")}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!isLoading && numbers.length === 0 ? (
        <p className="text-xs text-destructive">
          {t("Nenhum número de WhatsApp conectado nesta organização.")}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {t("O token só envia texto por este número. Ele não lê nem altera nada no CRM.")}
      </p>
    </div>
  );
}

/**
 * A `channel:<id>` scope in the token list: the raw scope (the id a partner may ask for as
 * "channel_session_id") followed by the number it points to, so the admin can check that the
 * token is on the right number without matching ids by hand.
 */
export function PinnedChannelBadge({ scope }: { scope: string }) {
  const t = useT();
  const { data: sessions } = useChannelSessions();
  const id = scope.slice(CHANNEL_SCOPE_PREFIX.length).toLowerCase();
  const session = (sessions ?? []).find((s) => s.id.toLowerCase() === id);

  return (
    <Badge variant="secondary" className="text-xs" data-testid="escopo-de-canal">
      {scope}
      {session ? (
        <span className="ml-1 text-muted-foreground">· {numberLabel(session, t)}</span>
      ) : null}
    </Badge>
  );
}
