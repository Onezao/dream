-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Idempotent Development Seed Data for dream schema (PostgreSQL)
-- Maps existing tauth.users accounts into Dream's 4 business role tables (admin / monitor / teacher / parent)

-- 1. 管理员白名单 (admin_accounts: 含全平台唯一永久主管理员 + 兼任普通管理员)
INSERT INTO dream.admin_accounts (id, account_id, display_name, status, is_permanent_primary, note, granted_by)
VALUES
    ('admDev000001', '89753001', 'Master Admin', 'ACTIVE', TRUE, 'Permanent primary master admin seed account', NULL),
    ('admDev000002', 'IZ3VGJCTN6DA', 'Leo (Ops)', 'ACTIVE', FALSE, 'Three-in-one Admin + Monitor + Parent seed', '89753001')
ON CONFLICT (account_id) WHERE deleted_at IS NULL DO NOTHING;

-- 2. 班长档案 (monitor_profiles)
INSERT INTO dream.monitor_profiles (id, account_id, status, display_name, phone, is_platform_direct)
VALUES
    ('monDev000000', '89753001', 'ACTIVE', 'Master Admin', NULL, TRUE),
    ('monDev000001', 'IZ3VGJCTN6DA', 'ACTIVE', 'Leo (班长)', '+8613800000001', FALSE),
    ('monDev000002', 'R4TQV2dtR22J', 'ACTIVE', 'Mia (班长)', '+8613800000002', FALSE)
ON CONFLICT (account_id) WHERE deleted_at IS NULL DO NOTHING;

-- 3. 教师档案 (teacher_profiles)
INSERT INTO dream.teacher_profiles (id, account_id, status, display_name, monitor_profile_id, intro_zh, intro_en)
VALUES
    (
        'tchDev000001',
        'wtbBG54vYqJT',
        'ACTIVE',
        'Teacher David',
        'monDev000002',
        '拥有8年少儿英语线上教学经验，擅长自然拼读与口语启发。',
        '8 years of online ESL teaching experience, specializing in phonics and conversational fluency.'
    )
ON CONFLICT (id) DO NOTHING;

-- 4. 学员档案 (student_profiles: 多孩家长 + 兼职家长 + UNBOUND 试课档案)
INSERT INTO dream.student_profiles (
    id, account_id, status, real_name, english_name, surname_initial, age, nickname, gender
)
VALUES
    ('stuDev000001', 'gsi7l5krHhWM', 'ACTIVE', '张爱丽丝', 'Alice', 'Z', 12, 'AliceZ12', 'female'),
    ('stuDev000002', 'gsi7l5krHhWM', 'ACTIVE', '张鲍勃', 'Bob', 'Z', 10, 'BobZ10', 'male'),
    ('stuDev000003', 'IZ3VGJCTN6DA', 'ACTIVE', '陈辛迪', 'Cindy', 'C', 9, 'CindyC09', 'female'),
    ('stuDev000004', NULL, 'UNBOUND', '林试听', 'Leo', 'L', 8, 'LeoL08', 'male')
ON CONFLICT (id) DO NOTHING;

-- 5. 用户语言与时区偏好 (user_preferences)
INSERT INTO dream.user_preferences (id, account_id, locale, timezone)
VALUES
    ('prfDev000001', '89753001', 'zh-CN', 'Asia/Shanghai'),
    ('prfDev000002', 'IZ3VGJCTN6DA', 'zh-CN', 'Asia/Shanghai'),
    ('prfDev000003', 'R4TQV2dtR22J', 'zh-CN', 'Asia/Shanghai'),
    ('prfDev000004', 'wtbBG54vYqJT', 'en-US', 'America/New_York'),
    ('prfDev000005', 'gsi7l5krHhWM', 'zh-CN', 'Asia/Shanghai')
ON CONFLICT (account_id) DO NOTHING;

-- 6. 系统运营参数 (P0 mutable): 自动续费紧急提醒提前小时数 (24-72)
INSERT INTO dream.system_configs (id, config_key, value_json, description, is_editable, is_locked_immutable)
VALUES
    ('cfg_rnwl_001', 'auto_renewal_urgent_remind_hours', '48'::jsonb, 'Auto-renewal urgent reminder lead hours (24-72)', TRUE, FALSE)
ON CONFLICT (config_key) WHERE deleted_at IS NULL DO NOTHING;

-- 6a. 系统运营参数 (P0 mutable): 试课学员单次购课/预排节数上限 (1-100)
INSERT INTO dream.system_configs (id, config_key, value_json, description, is_editable, is_locked_immutable)
VALUES
    ('cfg_tril_001', 'trial_order_max_lessons', '50'::jsonb, 'Max lessons per single 1v1 order/pre-schedule for UNBOUND trial student (1-100)', TRUE, FALSE)
ON CONFLICT (config_key) WHERE deleted_at IS NULL DO NOTHING;

-- 6b. 系统运营参数: 对公收款账号 (可选；未配置时详情页隐藏收款卡)
INSERT INTO dream.system_configs (id, config_key, value_json, description, is_editable, is_locked_immutable)
VALUES
    ('cfg_corp_001', 'corporate_collection_account', '{"accountName":"Dream Education","bankName":"Bank of China","accountNumber":"0000000000000000","remark":"Dev seed"}'::jsonb, 'Corporate collection bank account shown on transfer order detail', TRUE, FALSE)
ON CONFLICT (config_key) WHERE deleted_at IS NULL DO NOTHING;

-- 7. 全局老师价位字典 (7 档标准价位与唯一 Emoji 图标)
INSERT INTO dream.price_tiers (id, points, label_zh, label_en, icon, status, created_by)
VALUES
    ('prtDev000016', 16, '16积分', '16 Pts', '🍬', 'ACTIVE', NULL),
    ('prtDev000018', 18, '18积分', '18 Pts', '🍭', 'ACTIVE', NULL),
    ('prtDev000021', 21, '21积分', '21 Pts', '🍫', 'ACTIVE', NULL),
    ('prtDev000026', 26, '26积分', '26 Pts', '🍰', 'ACTIVE', NULL),
    ('prtDev000031', 31, '31积分', '31 Pts', '🧃', 'ACTIVE', NULL),
    ('prtDev000039', 39, '39积分', '39 Pts', '🍸', 'ACTIVE', NULL),
    ('prtDev000045', 45, '45积分', '45 Pts', '🍹', 'ACTIVE', NULL)
ON CONFLICT (points) WHERE deleted_at IS NULL
DO UPDATE SET
    icon = EXCLUDED.icon,
    updated_at = NOW()
WHERE dream.price_tiers.icon IS NULL OR btrim(dream.price_tiers.icon) = '';
