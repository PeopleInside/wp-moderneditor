<?php
/**
 * Supporto ai link ad ancora (#) su front-end e nelle anteprime WordPress (is_preview()).
 *
 * Risolve i principali motivi per cui i link ancora falliscono in anteprima e sul sito:
 *  1. Link con ID duplicato generati in precedenza (<a href="#sec" id="sec" class="mce-item-anchor">):
 *     rimuove l'id conflittuale dal link in uscita così il clic punta alla destinazione reale.
 *  2. Ancore legacy con solo attributo name (<a name="sec">): aggiunge id="sec" se non già presente.
 *  3. In anteprima WordPress (?preview=true / ?preview_id=... / is_preview()): converte eventuali link con URL completo
 *     o path dello stesso articolo + #ancora (es. /mia-pagina/#sec) in #sec locale all'anteprima,
 *     evitando che il clic abbandoni la bozza/anteprima verso la pagina pubblicata o un 404.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

final class MCE_Frontend_Anchors {

	private static ?MCE_Frontend_Anchors $instance = null;

	public static function instance(): MCE_Frontend_Anchors {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	private function __construct() {
		add_filter( 'the_content', array( $this, 'normalize_anchor_links_on_output' ), 26 );
		add_filter( 'render_block', array( $this, 'normalize_anchor_links_on_output' ), 26 );
		add_action( 'wp_enqueue_scripts', array( $this, 'enqueue' ), 20 );
	}

	private function is_preview_request(): bool {
		if ( is_preview() ) {
			return true;
		}
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- solo rilevamento modalità anteprima per gestione ancora client-side.
		if ( isset( $_GET['preview'] ) && 'true' === $_GET['preview'] ) {
			return true;
		}
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- solo rilevamento modalità anteprima per gestione ancora client-side.
		if ( isset( $_GET['preview_id'] ) ) {
			return true;
		}
		return false;
	}

	private function get_target_post_id(): int {
		$post_id = get_queried_object_id();
		if ( $post_id > 0 ) {
			return $post_id;
		}
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- solo lettura ID contestuale.
		foreach ( array( 'preview_id', 'page_id', 'p' ) as $key ) {
			// phpcs:ignore WordPress.Security.NonceVerification.Recommended
			if ( isset( $_GET[ $key ] ) ) {
				// phpcs:ignore WordPress.Security.NonceVerification.Recommended
				$candidate = absint( $_GET[ $key ] );
				if ( $candidate > 0 ) {
					return $candidate;
				}
			}
		}
		return 0;
	}

	public function enqueue(): void {
		$post_id        = $this->get_target_post_id();
		$is_preview     = $this->is_preview_request();
		$permalink_path = '';
		$post_slug      = '';

		if ( $post_id > 0 ) {
			$permalink = get_permalink( $post_id );
			if ( is_string( $permalink ) && '' !== $permalink ) {
				$parsed_path = wp_parse_url( $permalink, PHP_URL_PATH );
				if ( is_string( $parsed_path ) ) {
					$permalink_path = untrailingslashit( $parsed_path );
				}
			}
			$post_obj = get_post( $post_id );
			if ( $post_obj && ! empty( $post_obj->post_name ) ) {
				$post_slug = (string) $post_obj->post_name;
			}
		}

		$home_host = wp_parse_url( home_url(), PHP_URL_HOST );

		wp_enqueue_script(
			'mce-frontend-anchor-links',
			MCE_PLUGIN_URL . 'assets/js/frontend-anchor-links.js',
			array(),
			MCE_PLUGIN_VERSION,
			false // in head: corregge subito eventuali URL #ancora/?preview_id=... e intercetta clic anticipati
		);

		wp_localize_script(
			'mce-frontend-anchor-links',
			'mceFrontendAnchorsConfig',
			array(
				'isPreview'     => (bool) $is_preview,
				'postId'        => (int) $post_id,
				'postSlug'      => $post_slug,
				'permalinkPath' => $permalink_path,
				'homeHost'      => is_string( $home_host ) ? strtolower( $home_host ) : '',
			)
		);
	}

	/**
	 * Normalizza link e ancore in output per anteprima WordPress e front-end.
	 */
	public function normalize_anchor_links_on_output( string $content ): string {
		if ( '' === $content || false === stripos( $content, '<a' ) ) {
			return $content;
		}

		$is_preview     = $this->is_preview_request();
		$post_id        = $this->get_target_post_id();
		$permalink_path = '';
		$post_slug      = '';
		$home_host      = strtolower( (string) wp_parse_url( home_url(), PHP_URL_HOST ) );
		$home_host_bare = (string) preg_replace( '/^www\./i', '', $home_host );

		if ( $is_preview && $post_id > 0 ) {
			$permalink = get_permalink( $post_id );
			if ( is_string( $permalink ) && '' !== $permalink ) {
				$parsed_path    = wp_parse_url( $permalink, PHP_URL_PATH );
				$permalink_path = is_string( $parsed_path ) ? untrailingslashit( $parsed_path ) : '';
			}
			$post_obj = get_post( $post_id );
			if ( $post_obj && ! empty( $post_obj->post_name ) ) {
				$post_slug = (string) $post_obj->post_name;
			}
		}

		// Conta gli ID già presenti nel contenuto per evitare collisioni e non rimuovere l'unico target esistente.
		$used_ids  = array();
		$id_counts = array();
		if ( preg_match_all( '/\bid\s*=\s*(["\'])([^"\']+)\1/i', $content, $id_matches ) ) {
			foreach ( $id_matches[2] as $existing_id ) {
				$key               = strtolower( trim( $existing_id ) );
				$used_ids[ $key ]  = true;
				$id_counts[ $key ] = ( $id_counts[ $key ] ?? 0 ) + 1;
			}
		}
		if ( false !== stripos( $content, 'name=' ) && preg_match_all( '/<a\b([^>]*\bname\s*=\s*(["\'])([^"\']+)\2[^>]*)>/i', $content, $name_matches ) ) {
			foreach ( $name_matches[3] as $idx => $existing_name ) {
				if ( preg_match( '/\bhref\s*=/i', $name_matches[1][ $idx ] ) ) {
					continue;
				}
				$key               = strtolower( trim( $existing_name ) );
				$id_counts[ $key ] = ( $id_counts[ $key ] ?? 0 ) + 1;
			}
		}

		return (string) preg_replace_callback(
			'/<a\b([^>]*)>/i',
			static function ( array $m ) use ( &$used_ids, $id_counts, $is_preview, $post_id, $permalink_path, $post_slug, $home_host_bare ): string {
				$attrs = $m[1];

				$has_href = preg_match( '/\bhref\s*=\s*(["\'])(.*?)\1/is', $attrs, $href_match );
				$href_raw = $has_href ? html_entity_decode( trim( $href_match[2] ), ENT_QUOTES, 'UTF-8' ) : '';

				// 1. Aggiunge id="..." alle vecchie ancore <a name="..."> prive di href e id.
				if ( '' === $href_raw && preg_match( '/\bname\s*=\s*(["\'])([^"\']+)\1/i', $attrs, $name_match ) && ! preg_match( '/\bid\s*=/i', $attrs ) ) {
					$name_val = trim( $name_match[2] );
					if ( '' !== $name_val && ! isset( $used_ids[ strtolower( $name_val ) ] ) ) {
						$used_ids[ strtolower( $name_val ) ] = true;
						$attrs                                = ' id="' . esc_attr( $name_val ) . '"' . $attrs;
					}
				}

				if ( '' === $href_raw || false === strpos( $href_raw, '#' ) ) {
					return '<a' . $attrs . '>';
				}

				// 2. In anteprima WordPress: riscrive URL dello stesso post con #hash (es. /pagina/#sec) in #sec locale.
				if ( $is_preview && 0 !== strpos( $href_raw, '#' ) ) {
					$hash_pos = strpos( $href_raw, '#' );
					$fragment = substr( $href_raw, $hash_pos + 1 );
					// Se nel fragment fosse rimasta una query preview o slash finale (es. pt/?preview_id=...), pulisci
					$q_pos = strpos( $fragment, '?' );
					if ( false !== $q_pos ) {
						$fragment = substr( $fragment, 0, $q_pos );
					}
					$fragment = rtrim( $fragment, '/' );

					if ( '' !== $fragment ) {
						$parsed_link = wp_parse_url( $href_raw );
						if ( is_array( $parsed_link ) ) {
							$link_host      = isset( $parsed_link['host'] ) ? strtolower( $parsed_link['host'] ) : '';
							$link_host_bare = (string) preg_replace( '/^www\./i', '', $link_host );
							$same_host      = ( '' === $link_host_bare || ( '' !== $home_host_bare && $link_host_bare === $home_host_bare ) );
							if ( $same_host ) {
								$link_path    = isset( $parsed_link['path'] ) ? untrailingslashit( $parsed_link['path'] ) : '';
								$matches_post = false;

								if ( '' !== $permalink_path && $link_path === $permalink_path ) {
									$matches_post = true;
								} elseif ( '' !== $post_slug && preg_match( '#/' . preg_quote( $post_slug, '#' ) . '$#i', $link_path ) ) {
									$matches_post = true;
								} elseif ( ! empty( $parsed_link['query'] ) && $post_id > 0 ) {
									parse_str( $parsed_link['query'], $q_vars );
									$q_id = 0;
									if ( isset( $q_vars['p'] ) ) {
										$q_id = absint( $q_vars['p'] );
									} elseif ( isset( $q_vars['page_id'] ) ) {
										$q_id = absint( $q_vars['page_id'] );
									} elseif ( isset( $q_vars['preview_id'] ) ) {
										$q_id = absint( $q_vars['preview_id'] );
									}
									if ( $q_id === $post_id ) {
										$matches_post = true;
									}
								}

								if ( $matches_post ) {
									$new_href = '#' . $fragment;
									$attrs    = (string) preg_replace(
										'/\bhref\s*=\s*(["\']).*?\1/is',
										'href="' . esc_attr( $new_href ) . '"',
										$attrs,
										1
									);
									$href_raw = $new_href;
								}
							}
						}
					}
				}

				// 3. Rimuove eventuale id duplicato o classe mce-item-anchor da un <a href="#target"> solo se esiste un'altra destinazione.
				if ( 0 === strpos( $href_raw, '#' ) && strlen( $href_raw ) > 1 ) {
					$target_id = substr( $href_raw, 1 );
					if ( preg_match( '/\bid\s*=\s*(["\'])([^"\']+)\1/i', $attrs, $link_id_match ) ) {
						$link_id        = trim( $link_id_match[2] );
						$link_key       = strtolower( $link_id );
						$has_anchor_cls = (bool) preg_match( '/\bclass\s*=\s*(["\'])[^"\']*\bmce-item-anchor\b[^"\']*\1/i', $attrs );
						$has_other_dest = ( $id_counts[ $link_key ] ?? 0 ) > 1;
						if ( ( 0 === strcasecmp( $link_id, $target_id ) || $has_anchor_cls ) && $has_other_dest ) {
							$attrs = (string) preg_replace( '/\s*\bid\s*=\s*(["\'])[^"\']*\1/i', '', $attrs, 1 );
							if ( $has_anchor_cls ) {
								$attrs = (string) preg_replace_callback(
									'/\s*\bclass\s*=\s*(["\'])([^"\']*)\1/i',
									static function ( array $cm ): string {
										$cleaned = trim( (string) preg_replace( '/\bmce-item-anchor\b/i', '', $cm[2] ) );
										$cleaned = trim( (string) preg_replace( '/\s+/', ' ', $cleaned ) );
										return '' === $cleaned ? '' : ' class=' . $cm[1] . $cleaned . $cm[1];
									},
									$attrs,
									1
								);
							}
						}
					}
				}

				return '<a' . $attrs . '>';
			},
			$content
		);
	}
}
