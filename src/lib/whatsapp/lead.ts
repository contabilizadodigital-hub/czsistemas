/** Proposta feita a partir de uma conversa: o campo "lead" guarda "wa:<id do contato>". */
export const leadDoContato = (id: number) => `wa:${id}`;
export const contatoDoLead = (lead: string | null | undefined) => Number(/^wa:(\d+)$/.exec(lead ?? "")?.[1]) || null;
