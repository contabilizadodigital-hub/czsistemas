import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { abasVendas } from "@/lib/menu-vendas";

export default function InicioRelacionamento() {
  redirect(abasVendas(getDb()).relacionamento[0]?.[0] ?? "/integracoes#conectar");
}
