import { redirect } from "next/navigation";

/** Endereço antigo (até a 0.4.0): o atendimento agora é o WhatsApp da própria Central. */
export default function Antigo() {
  redirect("/whatsapp");
}
