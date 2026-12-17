-- 013: 微信提醒 token（每用户一条，RLS 仅本人可读写）
--
-- 为什么不加在 profiles 上：profiles 的 SELECT 策略是 USING (true)，
-- 所有登录用户能读全部行；token 放那里会被对方用 anon key 直接查出，
-- 进而可向你的微信推送任意内容。故独立建表并单独收紧策略。

CREATE TABLE IF NOT EXISTS public.user_reminders (
  user_id    uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  push_token text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_reminders ENABLE ROW LEVEL SECURITY;

-- 仅本人：读、写、删都限定 user_id = auth.uid()
DROP POLICY IF EXISTS "user_reminders_own" ON public.user_reminders;
CREATE POLICY "user_reminders_own" ON public.user_reminders
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());
