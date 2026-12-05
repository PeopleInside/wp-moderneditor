<?php
/**
 * Sottotitoli YouTube tradotti sul front-end.
 *
 * Per gli iframe YouTube che contengono cc_lang_pref=XX:
 *  - aggiunge enablejsapi=1 all'indirizzo, così il player è controllabile;
 *  - carica un piccolo script che seleziona la traccia XX oppure, se il video
 *    non ce l'ha, attiva la traduzione automatica di YouTube.
 *
 * Si può disattivare con: add_filter( 'mce_youtube_caption_translation', '__return_false' );
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

final class MCE_Frontend_Captions {

	private static ?MCE_Frontend_Captions $instance = null;

	public static function instance(): MCE_Frontend_Captions {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	private function __construct() {
		add_filter( 'the_content', array( $this, 'add_enablejsapi' ), 25 );
		add_action( 'wp_enqueue_scripts', array( $this, 'enqueue' ) );
	}

	private function is_enabled(): bool {
		return (bool) apply_filters( 'mce_youtube_caption_translation', true );
	}

	public function enqueue(): void {
		if ( ! $this->is_enabled() ) {
			return;
		}
		wp_enqueue_script(
			'mce-frontend-youtube-captions',
			MCE_PLUGIN_URL . 'assets/js/frontend-youtube-captions.js',
			array(),
			MCE_PLUGIN_VERSION,
			true
		);
	}

	/**
	 * Aggiunge enablejsapi=1 agli iframe YouTube con cc_lang_pref.
	 */
	public function add_enablejsapi( string $content ): string {
		if ( ! $this->is_enabled() || false === strpos( $content, 'cc_lang_pref=' ) ) {
			return $content;
		}

		return (string) preg_replace_callback(
			'/(<iframe\s+[^>]*?src=["\'])([^"\']+)(["\'][^>]*>)/i',
			static function ( array $m ): string {
				$src = $m[2];
				if (
					! preg_match( '#^(?:https?:)?//(?:www\.)?youtube(?:-nocookie)?\.com/embed/#i', $src )
					|| false === strpos( $src, 'cc_lang_pref=' )
					|| false !== strpos( $src, 'enablejsapi=' )
				) {
					return $m[0];
				}
				$sep = ( false === strpos( $src, '?' ) ) ? '?' : '&amp;';
				return $m[1] . $src . $sep . 'enablejsapi=1' . $m[3];
			},
			$content
		);
	}
}
