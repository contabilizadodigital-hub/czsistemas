import { redirect } from "next/navigation";

/** Endereço antigo (até a 0.4.0): a tela agora fica em WhatsApp. */
export default function Antigo() {
  redirect("/whatsapp/fechados");
}
