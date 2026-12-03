<?php
// =====================================================================
//  O QUE E PUXADO DE CADA REDE (via Windsor.ai)
//  'campos' => [ campo_no_windsor => nome_da_metrica_no_painel ]
//  Para incluir uma metrica nova basta acrescentar uma linha aqui.
// =====================================================================
return [
    'tiktok' => [
        'nome' => 'TikTok', 'connector' => 'tiktok_organic', 'dias' => 35,
        'consultas' => [
            ['campos' => [
                'followers_count' => 'seguidores_novos', 'total_followers_count' => 'seguidores_total',
                'video_views' => 'views', 'likes' => 'curtidas', 'comments' => 'comentarios',
                'shares' => 'compartilhamentos', 'profile_views' => 'visitas_perfil',
                'bio_link_clicks' => 'cliques_bio',
            ]],
        ],
        'posts' => ['dias' => 120, 'campos' => [
            'video_id' => 'post_id', 'video_create_datetime' => 'data', 'video_caption' => 'legenda',
            'video_share_url' => 'link', 'video_thumbnail_url' => 'thumb', 'video_reach' => 'alcance',
            'video_views_count' => 'views', 'video_likes' => 'curtidas', 'video_comments' => 'comentarios',
            'video_shares' => 'compartilhamentos', 'video_favorites' => 'salvos',
            'video_new_followers' => 'novos_seguidores',
        ]],
    ],

    // Instagram organico: conecte em windsor.ai (Instagram) para ativar.
    'instagram' => [
        'nome' => 'Instagram', 'connector' => 'instagram', 'dias' => 35,
        'consultas' => [
            ['campos' => [
                'follower_count' => 'seguidores_novos', 'followers_count' => 'seguidores_total',
                'reach' => 'alcance', 'views' => 'views', 'profile_views' => 'visitas_perfil',
                'website_clicks' => 'cliques_bio', 'accounts_engaged' => 'contas_engajadas',
                'total_interactions' => 'interacoes',
            ]],
        ],
        'posts' => ['dias' => 120, 'campos' => [
            'media_id' => 'post_id', 'timestamp' => 'data', 'media_type' => 'tipo', 'media_caption' => 'legenda',
            'media_permalink' => 'link', 'media_thumbnail_url' => 'thumb', 'media_reach' => 'alcance',
            'media_views' => 'views', 'media_like_count' => 'curtidas', 'media_comments_count' => 'comentarios',
            'media_shares' => 'compartilhamentos', 'media_saved' => 'salvos',
        ]],
    ],

    'site' => [
        'nome' => 'Site (GA4)', 'connector' => 'googleanalytics4', 'dias' => 35,
        'consultas' => [
            ['campos' => ['sessions' => 'sessoes', 'totalusers' => 'usuarios', 'newusers' => 'usuarios_novos']],
            ['dimensao' => ['source', 'medium'], 'campos' => ['sessions' => 'sessoes_origem']],
        ],
    ],

    'busca' => [
        'nome' => 'Google Busca (Search Console)', 'connector' => 'searchconsole', 'dias' => 35,
        'consultas' => [
            ['campos' => ['clicks' => 'cliques', 'impressions' => 'impressoes', 'position' => 'posicao']],
            ['dimensao' => ['query'], 'campos' => ['clicks' => 'cliques_termo', 'impressions' => 'impressoes_termo', 'position' => 'posicao_termo']],
            ['dimensao' => ['page'], 'campos' => ['clicks' => 'cliques_pagina', 'impressions' => 'impressoes_pagina']],
        ],
    ],

    'gmb' => [
        'nome' => 'Google Meu Negócio', 'connector' => 'google_my_business', 'dias' => 35,
        'consultas' => [
            ['campos' => [
                'impressions' => 'impressoes', 'call_clicks' => 'ligacoes', 'website_clicks' => 'cliques_site',
                'direction_requests' => 'rotas',
            ]],
        ],
    ],

    'meta_ads' => [
        'nome' => 'Anúncios Meta (Face/Insta)', 'connector' => 'facebook', 'dias' => 35,
        'consultas' => [
            ['dimensao' => ['campaign'], 'campos' => [
                'spend' => 'gasto', 'impressions' => 'impressoes', 'reach' => 'alcance', 'clicks' => 'cliques',
                'actions_lead' => 'leads',
                'actions_onsite_conversion_messaging_conversation_started_7d' => 'conversas',
            ]],
        ],
    ],
];
