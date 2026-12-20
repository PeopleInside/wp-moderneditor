<?php
/**
 * Sottotitoli YouTube mirati per URL, icona playlist in sovrimpressione e menu selettore video sul front-end.
 *
 * Funzionalità:
 *  1. Sottotitoli YouTube (attivi SOLO quando `cc_lang_pref=XX` è impostato nell'URL del video,
 *     e non è presente `cc_load_policy=0`):
 *     - preserva i parametri del player (cc_lang_pref, cc_load_policy, hl, list, listType, playlist, start)
 *       anche quando WordPress risolve un URL nudo tramite oEmbed;
 *     - aggiunge `enablejsapi=1` agli iframe YouTube sul front-end in modo da poter attivare la
 *       lingua richiesta sui video con `cc_lang_pref=` ed evitare che YouTube riapplichi in automatico
 *       i sottotitoli globali del browser ai video normali privi di `cc_lang_pref=`;
 *     - carica lo script front-end solo nelle pagine che contengono effettivamente embed YouTube.
 *  2. Playlist YouTube:
 *     - quando un video incorporato è una playlist (`list=...`, `listType=playlist`, `playlist=...` o `/embed/videoseries`),
 *       mostra una piccola icona discreta semi-trasparente nell'angolo del video prima che parta la riproduzione;
 *       cliccando l'icona si apre un menu con i video della playlist per passare subito a un altro video
 *       (disattivabile con: `add_filter( 'mce_youtube_playlist_badge', '__return_false' );`).
 *
 * I sottotitoli automatici si possono disattivare con:
 * `add_filter( 'mce_youtube_caption_translation', '__return_false' );`
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

final class MCE_Frontend_Captions {

	private static ?MCE_Frontend_Captions $instance = null;

	private bool $captions_script_enqueued = false;

	private bool $playlist_styles_needed = false;

	private bool $playlist_styles_printed = false;

	public static function instance(): MCE_Frontend_Captions {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	private function __construct() {
		add_filter( 'embed_oembed_html', array( $this, 'preserve_youtube_params_in_oembed' ), 15, 4 );
		add_filter( 'embed_oembed_html', array( $this, 'enhance_oembed_youtube_html' ), 99, 4 );
		add_filter( 'the_content', array( $this, 'process_content_youtube_embeds' ), 25 );
		add_filter( 'render_block', array( $this, 'process_content_youtube_embeds' ), 25 );
		add_filter( 'widget_text', array( $this, 'process_content_youtube_embeds' ), 25 );
		add_filter( 'widget_block_content', array( $this, 'process_content_youtube_embeds' ), 25 );
		add_action( 'wp_enqueue_scripts', array( $this, 'maybe_enqueue_early' ) );
		add_action( 'wp_footer', array( $this, 'print_playlist_styles' ), 20 );
		add_action( 'rest_api_init', array( $this, 'register_playlist_rest_routes' ) );
		add_action( 'wp_ajax_mce_yt_playlist', array( $this, 'handle_playlist_ajax_request' ) );
		add_action( 'wp_ajax_nopriv_mce_yt_playlist', array( $this, 'handle_playlist_ajax_request' ) );
	}

	private function is_enabled(): bool {
		return (bool) apply_filters( 'mce_youtube_caption_translation', true );
	}

	private function is_playlist_badge_enabled(): bool {
		return (bool) apply_filters( 'mce_youtube_playlist_badge', true );
	}

	private function is_italian_locale(): bool {
		$locale = function_exists( 'determine_locale' ) ? determine_locale() : get_locale();
		return 0 === strpos( strtolower( (string) $locale ), 'it' );
	}

	/**
	 * Lingua forzata dal filtro `mce_frontend_language` ('it' | 'en'), oppure stringa vuota.
	 * Se vuota, il front-end usa la lingua del browser del visitatore.
	 */
	private function get_forced_lang(): string {
		$forced = apply_filters( 'mce_frontend_language', '' );
		$forced = is_string( $forced ) ? strtolower( substr( trim( $forced ), 0, 2 ) ) : '';
		return in_array( $forced, array( 'it', 'en' ), true ) ? $forced : '';
	}

	/**
	 * Normalizza la lingua richiesta dal front-end a 'it' | 'en'.
	 * Se il valore non è valido usa la lingua del sito come ripiego.
	 */
	private function normalize_lang( string $raw = '' ): string {
		$raw = strtolower( substr( trim( $raw ), 0, 2 ) );
		if ( in_array( $raw, array( 'it', 'en' ), true ) ) {
			return $raw;
		}
		return $this->is_italian_locale() ? 'it' : 'en';
	}

	private function enqueue_captions_script(): void {
		if ( $this->captions_script_enqueued ) {
			return;
		}
		$this->captions_script_enqueued = true;

		wp_enqueue_script(
			'mce-frontend-youtube-captions',
			MCE_PLUGIN_URL . 'assets/js/frontend-youtube-captions.js',
			array(),
			MCE_PLUGIN_VERSION,
			true
		);

		wp_localize_script(
			'mce-frontend-youtube-captions',
			'mceYtFrontend',
			array(
				'captionsEnabled' => $this->is_enabled(),
				'playlistBadge'   => $this->is_playlist_badge_enabled(),
				'isItalian'       => $this->is_italian_locale(),
				'forceLang'       => $this->get_forced_lang(),
				'ajaxUrl'         => admin_url( 'admin-ajax.php' ),
				'playlistRestUrl' => rest_url( 'mce/v1/yt-playlist' ),
			)
		);
	}

	/**
	 * Carica lo script front-end in anticipo se il post principale contiene YouTube.
	 */
	public function maybe_enqueue_early(): void {
		if ( is_singular() ) {
			$post = get_queried_object();
			if (
				$post instanceof WP_Post
				&& ( false !== stripos( $post->post_content, 'youtube' ) || false !== stripos( $post->post_content, 'youtu.be' ) )
			) {
				$this->enqueue_captions_script();
			}
		}
	}

	/**
	 * Registra endpoint REST pubblico (solo ID/playlist YouTube strettamente validati + cache transient)
	 * per recuperare l'elenco completo dei video e i relativi titoli.
	 */
	public function register_playlist_rest_routes(): void {
		register_rest_route(
			'mce/v1',
			'/yt-playlist',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'handle_playlist_rest_request' ),
				'permission_callback' => '__return_true',
				'args'                => array(
					'lang'    => array(
						'required'          => false,
						'sanitize_callback' => 'sanitize_text_field',
					),
					'list'    => array(
						'required'          => false,
						'sanitize_callback' => 'sanitize_text_field',
					),
					'v'       => array(
						'required'          => false,
						'sanitize_callback' => 'sanitize_text_field',
					),
					'ids'     => array(
						'required'          => false,
						'sanitize_callback' => 'sanitize_text_field',
					),
					'refresh' => array(
						'required'          => false,
						'sanitize_callback' => 'sanitize_text_field',
					),
				),
			)
		);
	}

	/**
	 * Estrae un oggetto JSON bilanciato a partire dal marker `var ytInitialData = `.
	 */
	private function extract_yt_initial_data( string $html ): ?array {
		$marker = 'var ytInitialData = ';
		$pos    = strpos( $html, $marker );
		if ( false === $pos ) {
			$marker = 'window["ytInitialData"] = ';
			$pos    = strpos( $html, $marker );
		}
		if ( false === $pos ) {
			return null;
		}
		$start = strpos( $html, '{', $pos + strlen( $marker ) );
		if ( false === $start ) {
			return null;
		}

		$len       = strlen( $html );
		$depth     = 0;
		$in_string = false;
		$escape    = false;
		$end       = false;
		$limit     = min( $len, $start + 1500000 );

		for ( $i = $start; $i < $limit; $i++ ) {
			$ch = $html[ $i ];
			if ( $escape ) {
				$escape = false;
				continue;
			}
			if ( $in_string ) {
				if ( '\\' === $ch ) {
					$escape = true;
				} elseif ( '"' === $ch ) {
					$in_string = false;
				}
				continue;
			}
			if ( '"' === $ch ) {
				$in_string = true;
			} elseif ( '{' === $ch ) {
				$depth++;
			} elseif ( '}' === $ch ) {
				$depth--;
				if ( 0 === $depth ) {
					$end = $i;
					break;
				}
			}
		}

		if ( false === $end ) {
			return null;
		}

		$decoded = json_decode( substr( $html, $start, $end - $start + 1 ), true );
		return is_array( $decoded ) ? $decoded : null;
	}

	/**
	 * Raccoglie ricorsivamente i video da `ytInitialData` supportando sia `playlistVideoRenderer`
	 * sia il formato moderno `lockupViewModel`.
	 */
	private function collect_playlist_renderers( array $node, array &$items, array &$seen ): void {
		if ( isset( $node['playlistVideoRenderer'] ) && is_array( $node['playlistVideoRenderer'] ) ) {
			$r   = $node['playlistVideoRenderer'];
			$vid = isset( $r['videoId'] ) ? trim( (string) $r['videoId'] ) : '';
			if ( preg_match( '/^[a-zA-Z0-9_-]{11}$/', $vid ) && ! isset( $seen[ $vid ] ) ) {
				$title = '';
				if ( ! empty( $r['title']['runs'][0]['text'] ) ) {
					$title = trim( (string) $r['title']['runs'][0]['text'] );
				} elseif ( ! empty( $r['title']['simpleText'] ) ) {
					$title = trim( (string) $r['title']['simpleText'] );
				}
				$seen[ $vid ] = true;
				$items[]      = array(
					'id'    => $vid,
					'title' => $title,
				);
			}
			return;
		}

		if ( isset( $node['lockupViewModel'] ) && is_array( $node['lockupViewModel'] ) ) {
			$lvm = $node['lockupViewModel'];
			$vid = isset( $lvm['contentId'] ) ? trim( (string) $lvm['contentId'] ) : '';
			if ( preg_match( '/^[a-zA-Z0-9_-]{11}$/', $vid ) && ! isset( $seen[ $vid ] ) ) {
				$title     = '';
				$title_obj = $lvm['metadata']['lockupMetadataViewModel']['title'] ?? null;
				if ( is_array( $title_obj ) ) {
					if ( ! empty( $title_obj['content'] ) ) {
						$title = trim( (string) $title_obj['content'] );
					} elseif ( ! empty( $title_obj['runs'][0]['text'] ) ) {
						$title = trim( (string) $title_obj['runs'][0]['text'] );
					} elseif ( ! empty( $title_obj['simpleText'] ) ) {
						$title = trim( (string) $title_obj['simpleText'] );
					}
				}
				$seen[ $vid ] = true;
				$items[]      = array(
					'id'    => $vid,
					'title' => $title,
				);
			}
			return;
		}

		if ( isset( $node['playlistPanelVideoRenderer'] ) && is_array( $node['playlistPanelVideoRenderer'] ) ) {
			$pr  = $node['playlistPanelVideoRenderer'];
			$vid = isset( $pr['videoId'] ) ? trim( (string) $pr['videoId'] ) : '';
			if ( preg_match( '/^[a-zA-Z0-9_-]{11}$/', $vid ) && ! isset( $seen[ $vid ] ) ) {
				$title = '';
				if ( ! empty( $pr['title']['runs'][0]['text'] ) ) {
					$title = trim( (string) $pr['title']['runs'][0]['text'] );
				} elseif ( ! empty( $pr['title']['simpleText'] ) ) {
					$title = trim( (string) $pr['title']['simpleText'] );
				}
				$seen[ $vid ] = true;
				$items[]      = array(
					'id'    => $vid,
					'title' => $title,
				);
			}
			return;
		}

		foreach ( $node as $val ) {
			if ( is_array( $val ) ) {
				$this->collect_playlist_renderers( $val, $items, $seen );
			}
		}
	}

	/**
	 * Scarica la pagina pubblica YouTube (`/playlist?list=...` oppure fallback `/watch?v=...&list=...`)
	 * per ottenere i video della playlist in ordine esatto con titolo.
	 */
	private function fetch_playlist_from_yt_page( string $list_id, string $video_id = '', string $lang = 'en' ): array {
		$candidate_urls = array(
			'https://www.youtube.com/playlist?list=' . rawurlencode( $list_id ) . '&hl=' . rawurlencode( $lang ),
		);
		if ( preg_match( '/^[a-zA-Z0-9_-]{11}$/', $video_id ) ) {
			$candidate_urls[] = 'https://www.youtube.com/watch?v=' . rawurlencode( $video_id ) . '&list=' . rawurlencode( $list_id ) . '&hl=' . rawurlencode( $lang );
		}

		$headers = array(
			'User-Agent'      => 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
			'Accept-Language' => ( 'it' === $lang ) ? 'it-IT,it;q=0.9,en;q=0.5' : 'en-US,en;q=0.9',
			'Cookie'          => 'CONSENT=YES+cb.20210328-17-p0.en+FX+999; SOCS=CAISNQgDEitib3FfaWRlbnRpdHlfZnJvbnRlbmRfdWlzZXJ2ZXJfMjAyMzA4MjkuMDdfcDEYAiABGgYIgOu_pwY',
		);

		$items = array();
		foreach ( $candidate_urls as $url ) {
			$response = wp_remote_get(
				$url,
				array(
					'timeout' => 8.0,
					'headers' => $headers,
				)
			);

			if ( is_wp_error( $response ) || 200 !== (int) wp_remote_retrieve_response_code( $response ) ) {
				continue;
			}

			$body = wp_remote_retrieve_body( $response );
			if (
				'' === $body
				|| (
					false === strpos( $body, 'playlistVideoRenderer' )
					&& false === strpos( $body, 'lockupViewModel' )
					&& false === strpos( $body, 'playlistPanelVideoRenderer' )
				)
			) {
				continue;
			}

			$data = $this->extract_yt_initial_data( $body );
			if ( ! is_array( $data ) ) {
				continue;
			}

			$found = array();
			$seen  = array();
			$this->collect_playlist_renderers( $data, $found, $seen );
			if ( ! empty( $found ) ) {
				$items = $found;
				break;
			}
		}

		foreach ( $items as $it ) {
			if ( ! empty( $it['id'] ) && ! empty( $it['title'] ) ) {
				set_transient( $this->title_cache_key( $it['id'], $lang ), $it['title'], DAY_IN_SECONDS );
			}
		}

		return $items;
	}

	/**
	 * Fallback: scarica il feed RSS ufficiale della playlist (fino a 15 video).
	 */
	private function fetch_playlist_from_rss( string $list_id, string $lang = 'en' ): array {
		$feed_url = 'https://www.youtube.com/feeds/videos.xml?playlist_id=' . rawurlencode( $list_id );
		$response = wp_remote_get(
			$feed_url,
			array(
				'timeout'    => 3.5,
				'user-agent' => 'WordPress/' . get_bloginfo( 'version' ) . '; ' . home_url(),
			)
		);

		if ( is_wp_error( $response ) || 200 !== (int) wp_remote_retrieve_response_code( $response ) ) {
			return array();
		}

		$items = array();
		$body  = wp_remote_retrieve_body( $response );
		if ( '' !== $body && function_exists( 'simplexml_load_string' ) ) {
			$prev_err = libxml_use_internal_errors( true );
			$xml      = simplexml_load_string( $body, 'SimpleXMLElement', LIBXML_NONET | LIBXML_NOCDATA );
			libxml_clear_errors();
			libxml_use_internal_errors( $prev_err );

			if ( $xml instanceof SimpleXMLElement && isset( $xml->entry ) ) {
				foreach ( $xml->entry as $entry ) {
					$yt_children = $entry->children( 'http://www.youtube.com/xml/schemas/2015' );
					$vid         = isset( $yt_children->videoId ) ? trim( (string) $yt_children->videoId ) : '';
					$vtitle      = isset( $entry->title ) ? trim( (string) $entry->title ) : '';

					if ( '' === $vid && isset( $entry->id ) ) {
						$entry_id = (string) $entry->id;
						if ( preg_match( '/([a-zA-Z0-9_-]{11})$/', $entry_id, $m ) ) {
							$vid = $m[1];
						}
					}

					if ( preg_match( '/^[a-zA-Z0-9_-]{11}$/', $vid ) ) {
						$items[] = array(
							'id'    => $vid,
							'title' => $vtitle,
						);
						if ( '' !== $vtitle ) {
							set_transient( $this->title_cache_key( $vid, $lang ), $vtitle, DAY_IN_SECONDS );
						}
					}
				}
			}
		}

		return $items;
	}

	/**
	 * Chiave transient del titolo di un video, separata per lingua (it/en).
	 */
	private function title_cache_key( string $video_id, string $lang ): string {
		return 'mce_yt_vid_title_' . $lang . '_' . $video_id;
	}

	/**
	 * Restituisce i metadati (ID e titoli) di una playlist YouTube con caching transient.
	 */
	public function handle_playlist_rest_request( WP_REST_Request $request ): WP_REST_Response {
		$raw_list      = (string) $request->get_param( 'list' );
		$raw_v         = (string) $request->get_param( 'v' );
		$raw_ids       = (string) $request->get_param( 'ids' );
		$force_refresh = ! empty( $request->get_param( 'refresh' ) );
		$raw_lang      = (string) $request->get_param( 'lang' );
		return new WP_REST_Response( $this->build_playlist_payload( $raw_list, $raw_ids, $force_refresh, $raw_v, $raw_lang ), 200 );
	}

	/**
	 * Handler AJAX pubblico (`admin-ajax.php?action=mce_yt_playlist`) utilizzabile anche
	 * sui siti che bloccano le REST API agli utenti non autenticati.
	 */
	public function handle_playlist_ajax_request(): void {
		$raw_list      = isset( $_GET['list'] ) ? sanitize_text_field( wp_unslash( (string) $_GET['list'] ) ) : '';
		$raw_v         = isset( $_GET['v'] ) ? sanitize_text_field( wp_unslash( (string) $_GET['v'] ) ) : '';
		$raw_ids       = isset( $_GET['ids'] ) ? sanitize_text_field( wp_unslash( (string) $_GET['ids'] ) ) : '';
		$force_refresh = isset( $_GET['refresh'] ) && '1' === (string) $_GET['refresh'];
		$raw_lang      = isset( $_GET['lang'] ) ? sanitize_text_field( wp_unslash( (string) $_GET['lang'] ) ) : '';
		wp_send_json( $this->build_playlist_payload( $raw_list, $raw_ids, $force_refresh, $raw_v, $raw_lang ), 200 );
	}

	private function build_playlist_payload( string $raw_list, string $raw_ids, bool $force_refresh = false, string $raw_v = '', string $raw_lang = '' ): array {
		$lang = $this->normalize_lang( $raw_lang );
		$list_id = '';
		if ( '' !== $raw_list && preg_match( '/^[a-zA-Z0-9_-]{10,64}$/', $raw_list ) ) {
			$list_id = $raw_list;
		}
		$video_id = '';
		if ( '' !== $raw_v && preg_match( '/^[a-zA-Z0-9_-]{11}$/', $raw_v ) ) {
			$video_id = $raw_v;
		}

		$requested_ids = array();
		if ( '' !== $raw_ids ) {
			$parts = explode( ',', $raw_ids );
			foreach ( $parts as $part ) {
				$clean_id = trim( $part );
				if ( preg_match( '/^[a-zA-Z0-9_-]{11}$/', $clean_id ) && ! in_array( $clean_id, $requested_ids, true ) ) {
					$requested_ids[] = $clean_id;
					if ( count( $requested_ids ) >= 30 ) {
						break;
					}
				}
			}
		}

		$items  = array();
		$titles = array();

		if ( '' !== $list_id ) {
			$pl_cache_key = 'mce_yt_pl_full_v4_' . md5( $list_id . '_' . $lang );
			if ( $force_refresh ) {
				delete_transient( $pl_cache_key );
			}
			$cached_items = $force_refresh ? false : get_transient( $pl_cache_key );

			if ( is_array( $cached_items ) && ! empty( $cached_items ) ) {
				$items = $cached_items;
			} else {
				$items = $this->fetch_playlist_from_yt_page( $list_id, $video_id, $lang );
				if ( empty( $items ) ) {
					$items = $this->fetch_playlist_from_rss( $list_id, $lang );
				}
				if ( ! empty( $items ) ) {
					set_transient( $pl_cache_key, $items, 6 * HOUR_IN_SECONDS );
				}
			}

			foreach ( $items as $item ) {
				if ( ! empty( $item['id'] ) && ! empty( $item['title'] ) ) {
					$titles[ $item['id'] ] = $item['title'];
				}
			}
		}

		// Per eventuali ID richiesti (es. Mix RD... o video oltre i 100), usa cache o YouTube oEmbed.
		$live_fetches = 0;
		foreach ( $requested_ids as $vid ) {
			if ( isset( $titles[ $vid ] ) && '' !== $titles[ $vid ] ) {
				continue;
			}
			$title_cache_key = $this->title_cache_key( $vid, $lang );
			if ( $force_refresh ) {
				delete_transient( $title_cache_key );
			}
			$cached_title = $force_refresh ? false : get_transient( $title_cache_key );
			if ( is_string( $cached_title ) && '' !== $cached_title ) {
				$titles[ $vid ] = $cached_title;
				continue;
			}

			if ( $live_fetches >= 15 ) {
				continue;
			}
			$live_fetches++;

			$oembed_url = 'https://www.youtube.com/oembed?url=' . rawurlencode( 'https://www.youtube.com/watch?v=' . $vid ) . '&format=json';
			$resp       = wp_remote_get(
				$oembed_url,
				array(
					'timeout' => 2.5,
					'headers' => array(
						'Accept-Language' => ( 'it' === $lang ) ? 'it-IT,it;q=0.9,en;q=0.5' : 'en-US,en;q=0.9',
					),
				)
			);
			if ( ! is_wp_error( $resp ) && 200 === (int) wp_remote_retrieve_response_code( $resp ) ) {
				$data = json_decode( wp_remote_retrieve_body( $resp ), true );
				if ( is_array( $data ) && ! empty( $data['title'] ) ) {
					$clean_title    = trim( (string) $data['title'] );
					$titles[ $vid ] = $clean_title;
					set_transient( $title_cache_key, $clean_title, DAY_IN_SECONDS );
				}
			}
		}

		return array(
			'items'  => $items,
			'titles' => $titles,
		);
	}

	/**
	 * Preserva parametri YouTube (cc_lang_pref, cc_load_policy, hl, list, listType, playlist, t/start)
	 * quando WordPress trasforma un URL YouTube nudo tramite oEmbed.
	 *
	 * @param string|false $html
	 * @param string       $url
	 * @param array        $attr
	 * @param int          $post_id
	 * @return string|false
	 */
	public function preserve_youtube_params_in_oembed( $html, $url = '', $attr = array(), $post_id = 0 ) {
		if ( ! is_string( $html ) || '' === $html || ! is_string( $url ) || '' === $url ) {
			return $html;
		}
		if ( ! preg_match( '#^https?://(?:www\.|m\.)?(?:youtube(?:-nocookie)?\.com|youtu\.be)/#i', trim( $url ) ) ) {
			return $html;
		}

		$parsed_url = wp_parse_url( html_entity_decode( trim( $url ), ENT_QUOTES, 'UTF-8' ) );
		if ( ! is_array( $parsed_url ) ) {
			return $html;
		}

		$url_params = array();
		if ( ! empty( $parsed_url['query'] ) ) {
			parse_str( $parsed_url['query'], $url_params );
		}

		$allowed_keys = array( 'cc_lang_pref', 'cc_load_policy', 'hl', 'list', 'listType', 'playlist' );
		$to_preserve  = array();

		foreach ( $allowed_keys as $key ) {
			if ( isset( $url_params[ $key ] ) && '' !== $url_params[ $key ] ) {
				$val = (string) $url_params[ $key ];
				if ( preg_match( '/^[a-zA-Z0-9_,.\-]+$/', $val ) ) {
					$to_preserve[ $key ] = $val;
				}
			}
		}

		if ( isset( $url_params['start'] ) && preg_match( '/^\d+$/', (string) $url_params['start'] ) && (int) $url_params['start'] > 0 ) {
			$to_preserve['start'] = (string) (int) $url_params['start'];
		} elseif ( isset( $url_params['t'] ) ) {
			$sec = $this->parse_time_to_seconds( (string) $url_params['t'] );
			if ( $sec > 0 ) {
				$to_preserve['start'] = (string) $sec;
			}
		}

		if ( empty( $to_preserve ) ) {
			return $html;
		}

		return (string) preg_replace_callback(
			'/(<iframe\s+[^>]*?(?:data-src-cmplz|data-src|data-lazy-src|data-litespeed-src|data-cmplz-src|data-orig-src|src)\s*=\s*)(["\'])([^"\']+)\2([^>]*>)/i',
			static function ( array $m ) use ( $to_preserve ): string {
				$src = html_entity_decode( $m[3], ENT_QUOTES, 'UTF-8' );
				if ( ! preg_match( '#^(?:https?:)?//(?:www\.)?youtube(?:-nocookie)?\.com/embed#i', $src ) ) {
					return $m[0];
				}
				foreach ( $to_preserve as $k => $v ) {
					if ( ! preg_match( '/(?:^|[?&])' . preg_quote( $k, '/' ) . '=/i', $src ) ) {
						$src = add_query_arg( $k, $v, $src );
					}
				}
				return $m[1] . $m[2] . esc_url( $src ) . $m[2] . $m[4];
			},
			$html
		);
	}

	/**
	 * Hook finale su embed_oembed_html (priorità 99).
	 *
	 * @param string|false $html
	 * @param string       $url
	 * @param array        $attr
	 * @param int          $post_id
	 * @return string|false
	 */
	public function enhance_oembed_youtube_html( $html, $url = '', $attr = array(), $post_id = 0 ) {
		if ( ! is_string( $html ) || '' === $html || false === stripos( $html, 'youtube' ) ) {
			return $html;
		}
		if ( is_admin() || ( defined( 'REST_REQUEST' ) && REST_REQUEST ) ) {
			return $html;
		}
		return $this->process_content_youtube_embeds( $html );
	}

	/**
	 * Elabora gli iframe YouTube nei contenuti.
	 */
	public function process_content_youtube_embeds( string $content ): string {
		if ( '' === $content || false === stripos( $content, 'youtube' ) ) {
			return $content;
		}

		if ( doing_filter( 'get_the_excerpt' ) || doing_action( 'wp_head' ) ) {
			return $content;
		}

		$content = $this->add_enablejsapi( $content );

		if (
			$this->is_playlist_badge_enabled()
			&& (
				false !== stripos( $content, 'list=' )
				|| false !== stripos( $content, 'listType=' )
				|| false !== stripos( $content, 'playlist=' )
				|| false !== stripos( $content, 'videoseries' )
			)
		) {
			$content = $this->inject_playlist_badges( $content );
		}

		return $content;
	}

	/**
	 * Aggiunge enablejsapi=1 agli iframe YouTube sul front-end.
	 */
	public function add_enablejsapi( string $content ): string {
		$found_yt = false;
		$updated  = (string) preg_replace_callback(
			'/(<iframe\s+[^>]*?(?:data-src-cmplz|data-src|data-lazy-src|data-litespeed-src|data-cmplz-src|data-orig-src|src)\s*=\s*["\'])([^"\']+)(["\'][^>]*>)/i',
			static function ( array $m ) use ( &$found_yt ): string {
				$src = $m[2];
				if ( ! preg_match( '#^(?:https?:)?//(?:www\.)?youtube(?:-nocookie)?\.com/embed#i', $src ) ) {
					return $m[0];
				}
				$found_yt = true;

				$has_jsapi       = (bool) preg_match( '/(?:[?&]|&amp;|&#038;)enablejsapi=/i', $src );
				$has_cc_lang     = (bool) preg_match( '/(?:[?&]|&amp;|&#038;)cc_lang_pref=[a-zA-Z]{2,3}/i', $src );
				$has_cc_policy   = (bool) preg_match( '/(?:[?&]|&amp;|&#038;)cc_load_policy=/i', $src );

				$params_to_add = array();
				if ( ! $has_jsapi ) {
					$params_to_add[] = 'enablejsapi=1';
				}
				if ( ! $has_cc_lang && ! $has_cc_policy ) {
					$params_to_add[] = 'cc_load_policy=0';
				}

				if ( empty( $params_to_add ) ) {
					return $m[0];
				}

				$hash_pos = strpos( $src, '#' );
				$base     = ( false === $hash_pos ) ? $src : substr( $src, 0, $hash_pos );
				$hash     = ( false === $hash_pos ) ? '' : substr( $src, $hash_pos );
				$sep      = ( false === strpos( $base, '?' ) ) ? '?' : '&amp;';
				return $m[1] . $base . $sep . implode( '&amp;', $params_to_add ) . $hash . $m[3];
			},
			$content
		);

		if ( $found_yt ) {
			$this->enqueue_captions_script();
		}

		return $updated;
	}

	private function build_playlist_badge_html(): string {
		$is_it      = $this->is_italian_locale();
		$label      = $is_it ? 'Playlist YouTube — mostra video' : 'YouTube Playlist — show videos';
		$menu_title = $is_it ? 'Video nella playlist' : 'Videos in playlist';

		$svg = '<svg class="mce-yt-playlist-badge__icon" aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="currentColor" style="flex:0 0 auto;display:block;"><path d="M4 6h12v2H4V6zm0 4h12v2H4v-2zm0 4h8v2H4v-2zm10 0v6l5-3-5-3z"/></svg>';

		return '<span class="mce-yt-playlist-badge" data-mce-yt-playlist-badge="1" hidden>' .
			'<button type="button" class="mce-yt-playlist-toggle" aria-label="' . esc_attr( $label ) . '" title="' . esc_attr( $label ) . '" aria-expanded="false" aria-haspopup="menu">' .
				$svg .
				'<span class="mce-yt-playlist-badge__count" hidden></span>' .
			'</button>' .
			'<span class="mce-yt-playlist-menu" role="menu" aria-label="' . esc_attr( $menu_title ) . '" hidden></span>' .
			'</span>';
	}

	/**
	 * Inserisce la piccola icona semi-trasparente all'interno dell'area del video playlist
	 * (dentro eventuali wrapper 16:9 esistenti o dentro uno span `mce-yt-frame-wrap` per iframe nudi).
	 */
	private function inject_playlist_badges( string $content ): string {
		$is_playlist_iframe = static function ( string $html ): bool {
			return (bool) preg_match(
				'/<iframe\b[^>]*\b(?:data-src-cmplz|data-src|data-lazy-src|data-litespeed-src|data-cmplz-src|data-orig-src|src)\s*=\s*["\'][^"\']*youtube(?:-nocookie)?\.com\/embed(?:\/videoseries\b[^"\']*|[\/?][^"\']*(?:[?&](?:amp;|#038;)?(?:list=[a-zA-Z0-9_-]+|listType=playlist|playlist=[a-zA-Z0-9_-]+)))/i',
				$html
			);
		};

		$badge_html = $this->build_playlist_badge_html();
		$injected   = false;

		$wrapper_pattern = '/(<div\b[^>]*\b(?:wp-block-embed__wrapper|video-container|responsive-embed|embed-responsive|fluid-width-video-wrapper|ast-oembed-container|nv-iframe-embed|elementor-video)\b[^>]*>|<span\b[^>]*\bembed-youtube\b[^>]*>|<span\b[^>]*\bmce-yt-frame-wrap\b[^>]*>)\s*(?!<(?:div|span)\b[^>]*data-mce-yt-playlist-badge="1")((?:(?!<\/div>|<\/span>|<\/p>)[\s\S]){0,400}?<iframe\b[^>]*>[\s\S]*?<\/iframe>)/i';

		$content = (string) preg_replace_callback(
			$wrapper_pattern,
			static function ( array $m ) use ( $is_playlist_iframe, $badge_html, &$injected ): string {
				if ( false !== strpos( $m[2], 'data-mce-yt-playlist-badge="1"' ) || ! $is_playlist_iframe( $m[2] ) ) {
					return $m[0];
				}
				$injected = true;
				return $m[1] . $badge_html . $m[2];
			},
			$content
		);

		// Fallback per iframe nudi non dentro uno dei wrapper sopra.
		$bare_pattern = '/(<iframe\b[^>]*>[\s\S]*?<\/iframe>)/i';
		if ( preg_match_all( $bare_pattern, $content, $all_matches, PREG_OFFSET_CAPTURE ) ) {
			$delta = 0;
			foreach ( $all_matches[0] as $match ) {
				$iframe_html = $match[0];
				$pos         = $match[1] + $delta;
				if ( ! $is_playlist_iframe( $iframe_html ) ) {
					continue;
				}
				$before_window = substr( $content, max( 0, $pos - 1200 ), min( 1200, $pos ) );
				$last_close    = strripos( $before_window, '</iframe>' );
				if ( false !== $last_close ) {
					$before_window = substr( $before_window, $last_close + 9 );
				}
				if ( false !== strpos( $before_window, 'data-mce-yt-playlist-badge="1"' ) || false !== strpos( $before_window, 'data-mce-yt-wrap="1"' ) ) {
					continue;
				}
				$replacement = '<span class="mce-yt-frame-wrap" data-mce-yt-wrap="1">' . $badge_html . $iframe_html . '</span>';
				$content     = substr_replace( $content, $replacement, $pos, strlen( $iframe_html ) );
				$delta      += strlen( $replacement ) - strlen( $iframe_html );
				$injected    = true;
			}
		}

		if ( $injected ) {
			$this->playlist_styles_needed = true;
			$this->enqueue_captions_script();
		}

		return $content;
	}

	public function print_playlist_styles(): void {
		if ( ( ! $this->playlist_styles_needed && ! $this->captions_script_enqueued ) || $this->playlist_styles_printed ) {
			return;
		}
		if ( ! $this->is_playlist_badge_enabled() ) {
			return;
		}
		$this->playlist_styles_printed = true;
		?>
		<style id="mce-yt-playlist-styles">
			.mce-yt-frame-wrap {
				position: relative;
				display: block;
				width: 100%;
				max-width: 100%;
				line-height: 0;
				vertical-align: top;
			}
			.mce-yt-frame-wrap > iframe {
				display: block;
				max-width: 100%;
			}
			.wp-block-embed__wrapper,
			.video-container,
			.responsive-embed,
			.embed-responsive,
			.fluid-width-video-wrapper,
			.ast-oembed-container,
			.nv-iframe-embed,
			.elementor-video,
			.embed-youtube {
				position: relative;
			}
			.mce-yt-playlist-badge {
				display: block;
				position: absolute;
				top: 12px;
				left: 12px;
				z-index: 1050;
				line-height: normal;
				font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen-Sans, Ubuntu, Cantarell, sans-serif;
				pointer-events: none;
			}
			.mce-yt-playlist-badge[hidden] {
				display: none !important;
			}
			.mce-yt-playlist-toggle {
				appearance: none;
				pointer-events: auto;
				display: inline-flex;
				align-items: center;
				gap: 5px;
				margin: 0;
				padding: 5px 7px;
				border-radius: 6px;
				border: 1px solid rgba(59, 130, 246, 0.34);
				background: rgba(15, 23, 42, 0.56);
				backdrop-filter: blur(4px);
				-webkit-backdrop-filter: blur(4px);
				color: rgba(226, 232, 240, 0.92);
				font-family: inherit;
				font-size: 11px;
				line-height: 1;
				font-weight: 600;
				cursor: pointer;
				opacity: 0.76;
				box-shadow: 0 2px 6px rgba(2, 6, 23, 0.28);
				transition: opacity 0.2s ease, background-color 0.15s ease, border-color 0.15s ease, transform 0.15s ease;
			}
			.mce-yt-playlist-badge.is-playing:not(.is-open) .mce-yt-playlist-toggle {
				opacity: 0.28;
				pointer-events: auto;
			}
			.mce-yt-playlist-badge .mce-yt-playlist-toggle:hover,
			.mce-yt-playlist-badge .mce-yt-playlist-toggle:focus-visible,
			.mce-yt-playlist-badge.is-playing .mce-yt-playlist-toggle:hover,
			.mce-yt-playlist-badge.is-playing .mce-yt-playlist-toggle:focus-visible,
			.mce-yt-playlist-badge.is-open .mce-yt-playlist-toggle {
				opacity: 0.96;
				background: rgba(23, 37, 84, 0.9);
				border-color: rgba(96, 165, 250, 0.75);
				color: #ffffff;
				outline: none;
			}
			.mce-yt-playlist-badge__icon {
				color: #93c5fd;
			}
			.mce-yt-playlist-badge__count {
				font-size: 10.5px;
				font-weight: 700;
				color: #bfdbfe;
				letter-spacing: 0.01em;
			}
			.mce-yt-playlist-badge__count[hidden] {
				display: none;
			}
			.mce-yt-playlist-menu {
				display: block;
				pointer-events: auto;
				position: absolute;
				top: calc(100% + 6px);
				left: 0;
				width: min(330px, 84vw);
				background: rgba(15, 23, 42, 0.96);
				backdrop-filter: blur(8px);
				-webkit-backdrop-filter: blur(8px);
				color: #f1f5f9;
				border: 1px solid rgba(30, 64, 175, 0.65);
				border-radius: 8px;
				box-shadow: 0 12px 28px rgba(2, 6, 23, 0.55);
				overflow: hidden;
				z-index: 100000;
			}
			.mce-yt-playlist-menu[hidden] {
				display: none;
			}
			.mce-yt-playlist-menu__header {
				display: flex;
				align-items: center;
				justify-content: space-between;
				gap: 8px;
				padding: 7px 10px;
				background: #172554;
				border-bottom: 1px solid rgba(59, 130, 246, 0.25);
				font-size: 11.5px;
				font-weight: 700;
				color: #dbeafe;
			}
			.mce-yt-playlist-menu__nav {
				display: inline-flex;
				align-items: center;
				gap: 4px;
			}
			.mce-yt-playlist-navbtn {
				appearance: none;
				display: inline-flex;
				align-items: center;
				justify-content: center;
				gap: 3px;
				border: 1px solid rgba(96, 165, 250, 0.35);
				background: rgba(15, 23, 42, 0.75);
				color: #dbeafe;
				border-radius: 4px;
				padding: 2px 7px;
				font-size: 11px;
				font-weight: 600;
				cursor: pointer;
				line-height: 1.35;
			}
			.mce-yt-playlist-navbtn:hover:not(:disabled) {
				background: #1e3a8a;
				color: #ffffff;
			}
			.mce-yt-playlist-navbtn:disabled {
				opacity: 0.4;
				cursor: default;
			}
			.mce-yt-playlist-navbtn.is-loading svg {
				animation: mce-yt-spin 0.8s linear infinite;
			}
			@keyframes mce-yt-spin {
				from { transform: rotate(0deg); }
				to { transform: rotate(360deg); }
			}
			.mce-yt-playlist-menu__list {
				max-height: 215px;
				overflow-y: auto;
				padding: 4px;
				margin: 0;
				list-style: none;
			}
			.mce-yt-playlist-item {
				width: 100%;
				display: flex;
				align-items: center;
				gap: 8px;
				padding: 5px 7px;
				margin: 0;
				border: 0;
				border-radius: 5px;
				background: transparent;
				color: #e2e8f0;
				text-align: left;
				cursor: pointer;
				font-family: inherit;
				font-size: 12px;
				line-height: 1.3;
				transition: background-color 0.12s ease;
			}
			.mce-yt-playlist-item:hover,
			.mce-yt-playlist-item:focus-visible {
				background: rgba(30, 58, 138, 0.52);
				color: #ffffff;
				outline: none;
			}
			.mce-yt-playlist-item.is-active {
				background: rgba(29, 78, 216, 0.38);
				box-shadow: inset 2px 0 0 #60a5fa;
				color: #ffffff;
				font-weight: 600;
			}
			.mce-yt-playlist-item__idx {
				flex: 0 0 20px;
				font-size: 11px;
				font-weight: 700;
				color: #93c5fd;
				text-align: center;
			}
			.mce-yt-playlist-item__thumb {
				flex: 0 0 44px;
				width: 44px;
				height: 25px;
				object-fit: cover;
				border-radius: 3px;
				background: #1e293b;
			}
			.mce-yt-playlist-item__title {
				flex: 1 1 auto;
				min-width: 0;
				overflow: hidden;
				display: -webkit-box;
				-webkit-line-clamp: 2;
				-webkit-box-orient: vertical;
				word-break: break-word;
			}
			.mce-yt-playlist-menu__status {
				padding: 12px 14px;
				font-size: 12px;
				color: #94a3b8;
				text-align: center;
			}
			.mce-yt-playlist-retry {
				appearance: none;
				display: inline-block;
				margin-top: 8px;
				padding: 4px 10px;
				border-radius: 4px;
				border: 1px solid rgba(96, 165, 250, 0.45);
				background: rgba(30, 58, 138, 0.55);
				color: #dbeafe;
				font-family: inherit;
				font-size: 11px;
				font-weight: 600;
				cursor: pointer;
			}
			.mce-yt-playlist-retry:hover {
				background: #1d4ed8;
				color: #ffffff;
			}
		</style>
		<?php
	}

	private function parse_time_to_seconds( string $val ): int {
		$val = trim( $val );
		if ( preg_match( '/^\d+s?$/i', $val ) ) {
			return (int) rtrim( $val, 'sS' );
		}
		$seconds = 0;
		if ( preg_match( '/(\d+)h/i', $val, $m ) ) {
			$seconds += ( (int) $m[1] ) * 3600;
		}
		if ( preg_match( '/(\d+)m/i', $val, $m ) ) {
			$seconds += ( (int) $m[1] ) * 60;
		}
		if ( preg_match( '/(\d+)s/i', $val, $m ) ) {
			$seconds += (int) $m[1];
		}
		return $seconds;
	}
}
