-- Mensagem que a pessoa respondeu (citou) no WhatsApp: usada para casar a resposta da equipe com a pergunta da IA.
ALTER TABLE wa_message ADD COLUMN IF NOT EXISTS quoted_id TEXT;
-- Perguntas da IA de conversas que a equipe já assumiu não esperam mais resposta.
UPDATE wa_question q SET answered_at = now(), answer = '(a equipe assumiu a conversa)'
  FROM wa_conversation c WHERE c.id = q.conversation_id AND q.answered_at IS NULL AND c.ai_enabled = false;
