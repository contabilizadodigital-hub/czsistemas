import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { abasVendas } from "@/lib/menu-vendas";

export default function InicioMarketing() {
  redirect(abasVendas(getDb()).marketing[0]?.[0] ?? "/integracoes#conectar");
}
