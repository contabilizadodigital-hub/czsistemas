// Kept independent of server startup so persistence can be checked without a live CRM.
export function createAgentUpdateHandler(db) {
  return (req, res) => {
    const { name, role, niche, system_prompt, skills } = req.body || {};
    if (skills !== undefined && (!Array.isArray(skills) || skills.some(id => typeof id !== 'string' || !id.trim()))) {
      return res.status(400).json({ error: 'Envie uma lista de identificadores de skills válidos.' });
    }
    for (const value of [name, role, niche, system_prompt]) {
      if (value !== undefined && value !== null && typeof value !== 'string') {
        return res.status(400).json({ error: 'Os campos do agente devem ser textos.' });
      }
    }
    const result = db.prepare(`UPDATE agents SET
      name = COALESCE(?, name), role = COALESCE(?, role), niche = COALESCE(?, niche),
      system_prompt = COALESCE(?, system_prompt), skills_json = COALESCE(?, skills_json)
      WHERE id = ?`).run(
      name?.trim() || null, role || null, niche?.trim() || null, system_prompt?.trim() || null,
      skills === undefined ? null : JSON.stringify([...new Set(skills)]), req.params.id
    );
    if (!result.changes) return res.status(404).json({ error: 'Agente não encontrado.' });
    const saved = db.prepare('SELECT skills_json FROM agents WHERE id = ?').get(req.params.id);
    return res.json({ ok: true, skills: JSON.parse(saved.skills_json || '[]') });
  };
}
