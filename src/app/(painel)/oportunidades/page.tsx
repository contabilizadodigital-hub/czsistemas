import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { abasVendas } from "@/lib/menu-vendas";

export default function InicioOportunidades() {
  redirect(abasVendas(getDb()).oportunidades[0]?.[0] ?? "/integracoes#conectar");
}
