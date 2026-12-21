<?php

/*
 * This file is part of Modern Classic Editor.
 *
 * Modern Classic Editor is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 2 of the License, or
 * (at your option) any later version.
 *
 * Modern Classic Editor is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with Modern Classic Editor. If not, see <https://www.gnu.org/licenses/>.
 */

/**
 * Sostituisce TinyMCE bundlato in WordPress con una versione moderna (v7)
 * caricata da CDN, applicando dark mode e toolbar configurabile.
 *
 * @package ModernClassicEditor
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class MCE_Editor {

	private static ?MCE_Editor $instance = null;

	/**
	 * Ritorna l'ultima versione nota o attiva da usare su CDN per garantire
	 * il puntamento al pacchetto più recente disponibile per la major scelta.
	 */
	private function get_cdn_version(): string {
		$major = $this->current_major();
		$known = get_option( 'mce_tinymce_latest_known_version_' . $major, array() );
		if ( ! empty( $known['version'] ) ) {
			return (string) $known['version'];
		}
		$local = MCE_Vendor::instance()->get_active_local_version( $major );
		if ( ! empty( $local['version'] ) ) {
			return (string) $local['version'];
		}
		return $major;
	}

	/**
	 * jsDelivr: CDN pubblico, gratuito, senza limiti di caricamenti/account,
	 * a differenza di cdn.tiny.cloud che richiede una API key per uso
	 * continuativo. L'URL usa l'ultima versione nota di TinyMCE per la major
	 * selezionata nelle impostazioni, garantendo di caricare sempre la release più recente.
	 */
	private function cdn_base_script_url(): string {
		return 'https://cdn.jsdelivr.net/npm/tinymce@' . $this->get_cdn_version() . '/tinymce.min.js';
	}

	/**
	 * Root della stessa versione CDN, senza il file finale, usata come
	 * base_url per la risoluzione di temi/skin/icone/plugin lato JS.
	 */
	private function cdn_base_url(): string {
		return 'https://cdn.jsdelivr.net/npm/tinymce@' . $this->get_cdn_version();
	}

	/**
	 * Major TinyMCE attualmente selezionata nelle impostazioni del plugin
	 * ('7' o '8'), con fallback sicuro su '7' per qualunque valore non
	 * riconosciuto (stessa validazione applicata in MCE_Vendor).
	 */
	private function current_major(): string {
		$major = (string) MCE_Settings::get_option( 'tinymce_major' );
		return in_array( $major, array( '7', '8' ), true ) ? $major : '7';
	}

	public static function instance(): MCE_Editor {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	private function __construct() {
		// PROBLEMA REALE: WordPress concatena gli script admin in un'unica
		// richiesta servita da wp-admin/load-scripts.php, un entry point
		// "leggero" che NON carica i plugin (rifà solo wp_default_scripts()
		// da zero). Per questo, modificare ->src nel nostro hook normale non
		// basta: quando 'editor' finisce nel bundle concatenato, viene preso
		// dal file originale comunque. La soluzione corretta è escludere
		// 'editor' e 'wp-tinymce' dalla concatenazione con js_do_concat,
		// così WordPress li stampa come <script src="..."> individuali
		// nella richiesta normale (dove il nostro swap della src ha effetto).
		add_filter( 'js_do_concat', array( $this, 'exclude_legacy_editor_from_concat' ), 10, 2 );

		// Svuota la sorgente degli script core 'editor' (editor.min.js) e
		// 'wp-tinymce' (TinyMCE 4 legacy con jQuery integrato), agendo
		// direttamente sul registro di WP_Scripts mentre viene costruito.
		add_action( 'wp_default_scripts', array( $this, 'neutralize_legacy_editor_scripts' ), 100 );

		// Carica il nostro TinyMCE da CDN + script di inizializzazione, sia per l'editor
		// classico sia per i blocchi "Editor classico" (core/freeform) in Gutenberg.
		// Priorità alta (100) per essere certi di girare DOPO eventuali enqueue di temi/plugin.
		add_action( 'admin_enqueue_scripts', array( $this, 'enqueue_modern_tinymce' ), 100 );
		// Priorità 110: dopo WP Dark Mode (10) e dopo il nostro TinyMCE (100).
		add_action( 'admin_enqueue_scripts', array( $this, 'enqueue_wp_dark_mode_compat' ), 110 );
		add_action( 'enqueue_block_editor_assets', array( $this, 'enqueue_modern_tinymce' ), 100 );
		add_action( 'admin_enqueue_scripts', array( $this, 'sync_wp_dark_mode_block_editor' ), 110 );
		add_action( 'enqueue_block_assets', array( $this, 'enqueue_block_canvas_styles' ), 100 );

		add_filter( 'wp_default_editor', array( $this, 'filter_default_editor' ), 10, 1 );
		add_filter( 'wp_editor_settings', array( $this, 'filter_editor_settings' ), 10, 2 );
		add_filter( 'tiny_mce_before_init', array( $this, 'filter_tinymce_init_settings' ), 10, 2 );
		add_filter( 'content_save_pre', array( $this, 'normalize_links_on_save' ), 10 );
		add_filter( 'content_save_pre', array( $this, 'normalize_video_embeds_on_save' ), 11 );
		add_filter( 'the_content', array( $this, 'fix_image_alignment_on_output' ), 20 );
	}

	/**
	 * Forza l'editor di default su 'tinymce' per garantire che WordPress
	 * prepari il contenuto tramite wp_richedit_pre() preservando paragrafi e ritorni a capo.
	 */
	public function filter_default_editor( string $default ): string {
		if ( $this->should_load_modern_editor() ) {
			return 'tinymce';
		}
		return $default;
	}

	/**
	 * Esclude 'editor' e 'wp-tinymce' dalla concatenazione admin di WP,
	 * così vengono stampati come tag <script> individuali nella richiesta
	 * normale invece di passare per load-scripts.php (che non carica i
	 * plugin e quindi servirebbe sempre il file originale incompatibile).
	 */
	public function exclude_legacy_editor_from_concat( bool $do_concat, string $handle ): bool {
		if ( ! $this->should_load_modern_editor() ) {
			return $do_concat;
		}

		if ( in_array( $handle, array( 'editor', 'wp-tinymce', 'wp-tinymce-root', 'wp-tinymce-lists' ), true ) ) {
			return false;
		}

		return $do_concat;
	}

	/**
	 * Sostituisce la src di 'editor' e 'wp-tinymce' con un file JS inerte,
	 * solo nelle pagine dove carichiamo TinyMCE 7. Gli script restano
	 * "registrati" (niente notice per altri plugin che controllano
	 * wp_script_is()), ma non scaricano/eseguono più codice legacy.
	 * 'quicktags' viene lasciato intatto: non dipende dall'API TinyMCE
	 * legacy ed è usato anche da plugin terzi (es. SiteOrigin Page Builder).
	 */
	public function neutralize_legacy_editor_scripts( WP_Scripts $scripts ): void {
		if ( ! $this->should_load_modern_editor() ) {
			return;
		}

		$noop_src = MCE_PLUGIN_URL . 'assets/js/noop.js';

		foreach ( array( 'editor', 'wp-tinymce', 'wp-tinymce-root', 'wp-tinymce-lists' ) as $handle ) {
			if ( isset( $scripts->registered[ $handle ] ) ) {
				$scripts->registered[ $handle ]->src  = $noop_src;
				$scripts->registered[ $handle ]->deps = array();
				$scripts->registered[ $handle ]->ver  = MCE_PLUGIN_VERSION;
			}
		}
	}

	/**
	 * Determina se la pagina admin corrente è una pagina di editing
	 * dove ha senso caricare l'editor (post.php, post-new.php,
	 * widgets.php, customize.php, site-editor.php o wp_editor()).
	 */
	private function should_load_modern_editor(): bool {
		if ( ! is_admin() ) {
			return false;
		}

		global $pagenow;
		$editor_pages = array( 'post.php', 'post-new.php', 'widgets.php', 'customize.php', 'site-editor.php' );

		return in_array( $pagenow, $editor_pages, true );
	}

	/**
	 * Recupera il post type della schermata corrente di editing,
	 * senza richiedere get_current_screen() (non sempre disponibile
	 * nei hook precoci come wp_default_scripts).
	 */
	private function get_current_post_type_from_request(): string {
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- solo lettura per contesto, nessuna azione eseguita.
		if ( isset( $_GET['post'] ) ) {
			$post = get_post( absint( $_GET['post'] ) );
			return $post ? $post->post_type : '';
		}

		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- solo lettura per contesto, nessuna azione eseguita.
		if ( isset( $_GET['post_type'] ) ) {
			return sanitize_key( wp_unslash( $_GET['post_type'] ) );
		}

		global $pagenow;
		if ( 'post-new.php' === $pagenow ) {
			return 'post'; // Default di WordPress quando non è specificato post_type.
		}

		return '';
	}

	/**
	 * Carica TinyMCE (da CDN o da file locali, in base alle impostazioni)
	 * e lo script di inizializzazione del plugin, passando in JS le
	 * impostazioni salvate (dark mode, toolbar, ecc.).
	 */
	public function enqueue_modern_tinymce( string $hook = '' ): void {
		static $enqueued = false;
		if ( $enqueued || ! $this->should_load_modern_editor() ) {
			return;
		}
		$enqueued = true;

		// Carica sempre la libreria WP Media di WordPress per la gestione multimediale
		if ( function_exists( 'wp_enqueue_media' ) ) {
			wp_enqueue_media();
		}

		$settings    = MCE_Settings::get();
		$use_local   = 'local' === $settings['editor_source'];
		$vendor      = MCE_Vendor::instance();
		$local_info  = $vendor->get_active_local_version();
		$source_url  = $this->cdn_base_script_url();
		$base_url    = $this->cdn_base_url();

		if ( $use_local ) {
			if ( $vendor->is_version_complete( $local_info['dir'] ) ) {
				$source_url = $local_info['url'] . 'tinymce.min.js';
				$base_url   = $local_info['url'];
			} else {
				// Sicurezza: se la modalità locale è selezionata ma il bundle
				// risultasse incompleto (es. cartella uploads danneggiata),
				// torniamo al CDN piuttosto che rompere l'editor.
				$use_local = false;
			}
		}

		wp_enqueue_script(
			'mce-modern-tinymce',
			$source_url,
			array(),
			$use_local ? $local_info['version'] : MCE_PLUGIN_VERSION,
			false // in head: TinyMCE deve essere disponibile prima dell'init di WP.
		);

		wp_add_inline_script(
			'mce-modern-tinymce',
			'if(typeof tinymce !== "undefined" && !tinymce.$){window.tinymce.$ = window.jQuery || window.$;}',
			'after'
		);

		$init_deps = array( 'mce-modern-tinymce' );
		if ( wp_script_is( 'wp-editor', 'enqueued' ) ) {
			$init_deps[] = 'wp-editor';
		}
		if ( wp_script_is( 'editor', 'enqueued' ) ) {
			$init_deps[] = 'editor';
		}

		wp_enqueue_script(
			'mce-modern-tinymce-init',
			MCE_PLUGIN_URL . 'assets/js/editor-init.js',
			$init_deps,
			MCE_PLUGIN_VERSION,
			true
		);

		wp_enqueue_style(
			'mce-modern-tinymce-admin',
			MCE_PLUGIN_URL . 'assets/css/editor-admin.css',
			array(),
			MCE_PLUGIN_VERSION
		);

		$post_id      = isset( $_GET['post'] ) ? absint( $_GET['post'] ) : 0; // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- solo lettura per contesto, nessuna azione eseguita.
		$lang         = $this->get_tinymce_language();
		$language_url = $this->get_language_url( $lang, $use_local );

		wp_localize_script(
			'mce-modern-tinymce-init',
			'mceModernSettings',
			array(
				'darkMode'              => $settings['dark_mode'],
				'toolbarMode'           => $settings['toolbar_mode'],
				'enableMenubar'         => (bool) $settings['enable_menubar'],
				'editorHeight'          => (int) ( $settings['editor_height'] ?? 600 ),
				'toolbarPresets'        => $this->get_toolbar_presets(),
				'oembedProxyUrl'        => rest_url( 'oembed/1.0/proxy' ),
				'restNonce'             => wp_create_nonce( 'wp_rest' ),
				'postId'                => $post_id,
				'embedPreviewPluginUrl' => MCE_PLUGIN_URL . 'assets/js/tinymce-embed-preview.js',
				'isItalian'             => ( 0 === strpos( strtolower( function_exists( 'get_user_locale' ) ? get_user_locale() : get_locale() ), 'it' ) ),
				'editorBaseUrl'         => untrailingslashit( $base_url ),
				'language'              => $lang,
				'languageUrl'           => $language_url,
				'enableImageAlignment'  => (bool) ( $settings['enable_image_alignment'] ?? true ),
			)
		);
	}

	/**
	 * Compatibilità con WP Dark Mode.
	 *
	 * WP Dark Mode considera post.php e post-new.php come pagine Gutenberg
	 * (a meno che non siano attivi i plugin "Classic Editor" o TinyMCE
	 * Advanced) e quindi non vi carica il proprio script per il backend.
	 * Quando la schermata usa l'editor classico lo carichiamo noi.
	 */
	public function enqueue_wp_dark_mode_compat( string $hook = '' ): void {
		if ( ! in_array( $hook, array( 'post.php', 'post-new.php' ), true ) ) {
			return;
		}

		// Agisce solo se WP Dark Mode è attivo in questa pagina.
		if ( ! defined( 'WP_DARK_MODE_ASSETS' ) || ! wp_script_is( 'wp-dark-mode-common', 'enqueued' ) ) {
			return;
		}

		// Nell'editor a blocchi lasciamo il comportamento originale.
		$screen = get_current_screen();
		if ( ! $screen || $screen->is_block_editor() ) {
			return;
		}

		wp_enqueue_script(
			'wp-dark-mode-dark-mode',
			WP_DARK_MODE_ASSETS . 'js/admin-dark-mode.min.js',
			array(),
			defined( 'WP_DARK_MODE_VERSION' ) ? WP_DARK_MODE_VERSION : MCE_PLUGIN_VERSION,
			false // in head, come fa WP Dark Mode nelle altre pagine.
		);

		// WP Dark Mode usa tinymce.editors, rimosso nelle versioni recenti di TinyMCE.
		wp_add_inline_script(
			'mce-modern-tinymce',
			'if(window.tinymce && !window.tinymce.editors){Object.defineProperty(window.tinymce,"editors",{configurable:true,get:function(){return window.tinymce.get();}});}',
			'after'
		);
	}

	/**
	 * Fa funzionare l'interruttore Light/Dark di WP Dark Mode nell'editor a blocchi.
	 *
	 * In Gutenberg WP Dark Mode non carica lo script che gestisce l'interruttore
	 * della barra di amministrazione e usa solo i temi del proprio menu editor
	 * (localStorage "wp_dark_mode_gb"). Qui colleghiamo le due cose.
	 */
	public function sync_wp_dark_mode_block_editor(): void {
		$screen = get_current_screen();
		if ( ! $screen || ! $screen->is_block_editor() || ! wp_script_is( 'wp-dark-mode-common', 'enqueued' ) ) {
			return;
		}

		$script = <<<'JS'
( function () {
	var config = window.wp_dark_mode_admin_json;
	var options = config && config.options;
	if ( ! options || ! options.admin_enabled || ! options.admin_enabled_block_editor ) {
		return;
	}

	var root   = document.documentElement;
	var themes = [ 'darkmode', 'chathams', 'pumpkin', 'mustard', 'concord' ];

	function read( key ) {
		try { return localStorage.getItem( key ); } catch ( e ) { return null; }
	}
	function write( key, value ) {
		try { localStorage.setItem( key, value ); } catch ( e ) {}
	}
	function isDarkNow() {
		return themes.some( function ( t ) {
			return root.classList.contains( 'wp-dark-mode-theme-' + t );
		} );
	}
	function apply( dark ) {
		var current = read( 'wp_dark_mode_gb' );
		if ( themes.indexOf( current ) > -1 ) {
			write( 'mce_wp_dark_mode_last_theme', current );
		}
		var last  = read( 'mce_wp_dark_mode_last_theme' );
		var theme = dark ? ( themes.indexOf( last ) > -1 ? last : 'darkmode' ) : 'default';

		write( 'wp_dark_mode_gb', theme );
		themes.concat( 'default' ).forEach( function ( t ) {
			root.classList.remove( 'wp-dark-mode-theme-' + t );
		} );
		root.classList.add( 'wp-dark-mode-theme-' + theme );

		var toggle = document.querySelector( '.wp-dark-mode-admin-bar-switch .switch' );
		if ( toggle ) {
			toggle.classList.toggle( 'active', dark );
		}
	}

	var saved = document.cookie.match( /(?:^|;)\s*wp-dark-mode-admin\s*=\s*(true|false)/ );
	if ( saved ) {
		apply( 'true' === saved[1] );
	}

	document.addEventListener( 'click', function ( event ) {
		if ( ! event.target.closest( '.wp-dark-mode-admin-bar-switch' ) ) {
			return;
		}
		var dark = ! isDarkNow();
		apply( dark );
		// Stesso cookie usato da WP Dark Mode nel resto della bacheca.
		var expires = new Date( Date.now() + 365 * 24 * 60 * 60 * 1000 ).toUTCString();
		document.cookie = 'wp-dark-mode-admin=' + dark + ';expires=' + expires + ';path=/';
	} );
}() );
JS;

		wp_add_inline_script( 'wp-dark-mode-common', $script, 'after' );

		// La barra in basso dell'editor non è coperta dai temi di WP Dark Mode.
		$colors = array(
			'darkmode' => '#1b2836',
			'chathams' => '#171717',
			'pumpkin'  => '#1e1d19',
			'mustard'  => '#151819',
			'concord'  => '#171717',
		);
		$css = '';
		foreach ( $colors as $theme => $color ) {
			$footer = "html.wp-dark-mode-theme-{$theme} .interface-interface-skeleton__footer";
			$css   .= "{$footer},{$footer} *{background-color:{$color}!important;color:#fff!important;}";
		}

		// I temi scuri danno uno sfondo pieno anche agli strati trasparenti che
		// Gutenberg stende sopra l'area di scrittura, nascondendo il testo.
		// L'ID serve a superare la specificità delle regole di WP Dark Mode.
		$css .= '#editor .block-editor-iframe__scale-container > div[tabindex],'
			. '#editor .block-editor-writing-flow__canvas-stop *'
			. '{background:transparent!important;}';

		wp_add_inline_style( 'wp-dark-mode-admin-common', $css );
	}

	/**
	 * Carica editor-admin.css anche dentro l'iframe canvas di Gutenberg (WP 6.x+),
	 * così i badge visivi delle ancore sono visibili nel blocco Classico inline.
	 */
	public function enqueue_block_canvas_styles(): void {
		if ( ! is_admin() || ! $this->should_load_modern_editor() ) {
			return;
		}

		wp_enqueue_style(
			'mce-modern-tinymce-admin',
			MCE_PLUGIN_URL . 'assets/css/editor-admin.css',
			array(),
			MCE_PLUGIN_VERSION
		);
	}

	/**
	 * Mappa la lingua utente/sito di WordPress nel codice lingua per TinyMCE.
	 */
	private function get_tinymce_language(): string {
		$locale = get_user_locale();
		if ( empty( $locale ) || 'en_US' === $locale ) {
			return 'en';
		}

		$map = array(
			'it_IT'        => 'it',
			'it_IT_formal' => 'it',
			'es_ES'        => 'es',
			'es_CL'        => 'es',
			'es_MX'        => 'es',
			'es_AR'        => 'es',
			'es_CO'        => 'es',
			'es_PE'        => 'es',
			'es_VE'        => 'es',
			'fr_FR'        => 'fr_FR',
			'fr_BE'        => 'fr_FR',
			'fr_CA'        => 'fr_FR',
			'de_DE'        => 'de',
			'de_DE_formal' => 'de',
			'de_CH'        => 'de',
			'de_AT'        => 'de',
			'pt_BR'        => 'pt_BR',
			'pt_PT'        => 'pt_PT',
			'nl_NL'        => 'nl',
			'nl_BE'        => 'nl',
			'ru_RU'        => 'ru',
			'ja'           => 'ja',
			'zh_CN'        => 'zh_CN',
			'zh_TW'        => 'zh_TW',
		);

		if ( isset( $map[ $locale ] ) ) {
			return $map[ $locale ];
		}

		$short = strtolower( substr( $locale, 0, 2 ) );
		return ! empty( $short ) ? $short : 'en';
	}

	/**
	 * Determina l'URL del pacchetto lingua di TinyMCE se disponibile.
	 */
	private function get_language_url( string $lang, bool $use_local ): string {
		if ( 'en' === $lang ) {
			return '';
		}

		$local_file = MCE_PLUGIN_DIR . 'assets/langs/' . $lang . '.js';
		if ( file_exists( $local_file ) ) {
			return MCE_PLUGIN_URL . 'assets/langs/' . $lang . '.js';
		}

		if ( ! $use_local ) {
			return 'https://cdn.jsdelivr.net/npm/tinymce-i18n@latest/langs7/' . $lang . '.js';
		}

		return '';
	}

	/**
	 * Verifica se per il post type indicato è attivo l'editor classico
	 * (perché disattivato Gutenberg da questo plugin, o perché il tipo
	 * di contenuto non supporta comunque l'editor a blocchi).
	 */
	private function uses_classic_editor( string $post_type ): bool {
		if ( ! post_type_supports( $post_type, 'editor' ) ) {
			return false;
		}
		return ! use_block_editor_for_post_type( $post_type );
	}

	/**
	 * Preset di toolbar in stile "TinyMCE Advanced", selezionabili dalle impostazioni.
	 */
	private function get_toolbar_presets(): array {
		return array(
			'standard' => "undo redo | blocks | bold italic | bullist numlist | link unlink anchor link_anchor wp_add_media | blockquote | wp_save",
			'extended' => "undo redo | blocks fontfamily fontsize | bold italic underline strikethrough | forecolor backcolor | alignleft aligncenter alignright alignjustify lineheight\nbullist numlist outdent indent | link unlink anchor link_anchor wp_add_media | image media table charmap emoticons | removeformat | wp_save | code preview fullscreen | searchreplace visualblocks",
			'full'     => "undo redo | blocks fontfamily fontsize | bold italic underline strikethrough subscript superscript | forecolor backcolor | alignleft aligncenter alignright alignjustify lineheight\nbullist numlist outdent indent | link unlink anchor link_anchor wp_add_media | image media table charmap emoticons | removeformat | wp_save | code preview fullscreen | searchreplace visualblocks",
		);
	}

	/**
	 * WordPress, quando genera le impostazioni per wp_editor(), include
	 * tinymce => true di default: lo lasciamo intatto, ma assicuriamoci
	 * che quicktags resti disponibile come fallback (pulsante "Testo").
	 */
	public function filter_editor_settings( array $settings, string $editor_id ): array {
		if ( ! $this->should_load_modern_editor() ) {
			return $settings;
		}
		$settings['quicktags'] = true;
		return $settings;
	}

	/**
	 * Adatta le impostazioni tinymce restituite da WordPress (es. per i blocchi
	 * Gutenberg o per wp_editor()) in modo che usino TinyMCE moderno.
	 */
	public function filter_tinymce_init_settings( array $mceInit, string $editor_id = '' ): array {
		if ( ! $this->should_load_modern_editor() ) {
			return $mceInit;
		}

		$settings   = MCE_Settings::get();
		$use_local  = 'local' === $settings['editor_source'];
		$vendor     = MCE_Vendor::instance();
		$local_info = $vendor->get_active_local_version();
		$base_url   = $this->cdn_base_url();

		if ( $use_local && $vendor->is_version_complete( $local_info['dir'] ) ) {
			$base_url = $local_info['url'];
		}

		$mceInit['license_key']                 = 'gpl';
		$mceInit['theme']                       = 'silver';
		$mceInit['base_url']                    = untrailingslashit( $base_url );
		$mceInit['entity_encoding']             = 'raw';
		$mceInit['forced_root_block']           = 'p';
		$mceInit['keep_styles']                 = true;
		$mceInit['remove_trailing_brs']         = false;
		$mceInit['end_container_on_empty_block'] = true;
		$mceInit['wpautop']                     = true;
		$mceInit['media_live_embeds']           = true;
		$mceInit['convert_urls']                = false;
		$mceInit['relative_urls']               = false;
		$mceInit['extended_valid_elements']     = 'iframe[src|title|width|height|allowfullscreen|frameborder|style|class|id|loading|referrerpolicy],p[style|class|id|align],+span[style|class|id],img[*],figure[*],figcaption[*],+a[id|name|href|target|rel|title|class|style]';
		$mceInit['image_advtab']                = true;
		$mceInit['image_caption']               = true;
		$mceInit['add_unload_trigger']         = false;

		// Rimuove i plugin TinyMCE 4 legacy non supportati o sostituiti in TinyMCE 7/8
		// e garantisce la presenza dei plugin moderni
		$legacy           = array( 'wpeditimage', 'wpgallery', 'wpemoji', 'wpdialogs', 'wplink', 'wpview', 'colorpicker', 'textcolor', 'wordpress', 'wpautoresize', 'wptextpattern', 'tabfocus', 'hr', 'paste', 'anchor', 'contextmenu', 'spellchecker' );
		$required_plugins = array( 'advlist', 'autolink', 'lists', 'link', 'image', 'charmap', 'preview', 'searchreplace', 'visualblocks', 'code', 'fullscreen', 'insertdatetime', 'media', 'table', 'wordcount', 'emoticons', 'wpembedpreview' );

		$plugins  = ! empty( $mceInit['plugins'] ) ? ( is_array( $mceInit['plugins'] ) ? $mceInit['plugins'] : preg_split( '/[,\s]+/', $mceInit['plugins'] ) ) : array();
		$filtered = array_diff( $plugins, $legacy );
		$merged   = array_unique( array_merge( $filtered, $required_plugins ) );

		$mceInit['plugins'] = implode( ',', array_filter( $merged ) );

		return $mceInit;
	}

	/**
	 * Frontend: corregge i contenuti già salvati in cui una classe alignleft/alignright
	 * convive con un style="float: none" (che annulla l'allineamento sul sito pubblicato).
	 */
	public function fix_image_alignment_on_output( string $content ): string {
		if ( false === strpos( $content, 'align' ) || false === strpos( $content, 'float' ) ) {
			return $content;
		}
		return (string) preg_replace_callback(
			'/<img\b[^>]*>/i',
			static function ( array $m ): string {
				$tag = $m[0];
				if ( ! preg_match( '/\bclass\s*=\s*["\'][^"\']*\balign(left|right)\b/i', $tag, $c ) ) {
					return $tag;
				}
				$side = strtolower( $c[1] );
				return (string) preg_replace_callback(
					'/\bstyle\s*=\s*(["\'])(.*?)\1/is',
					static function ( array $s ) use ( $side ): string {
						$css = preg_replace( '/(^|;)\s*float\s*:\s*[^;]*/i', '$1', $s[2] );
						$css = trim( (string) $css, "; \t" );
						$css = 'float: ' . $side . ( '' !== $css ? '; ' . $css : '' ) . ';';
						return 'style=' . $s[1] . $css . $s[1];
					},
					$tag,
					1
				);
			},
			$content
		);
	}

	/**
	 * Corregge automaticamente i link esterni privi di protocollo al salvataggio
	 * (es. <a href="marcoborla.com"> diventa <a href="https://marcoborla.com">),
	 * lasciando intatti i link relativi che iniziano per / (es. /nomecartella/immagine.jpg),
	 * ancore (#), query (?) o URL con schema già definito (http://, mailto:, tel:, ecc.).
	 */
	public function normalize_links_on_save( string $content ): string {
		if ( empty( $content ) || ( false === strpos( $content, '<a ' ) && false === strpos( $content, '<a	' ) ) ) {
			return $content;
		}

		return (string) preg_replace_callback(
			'/(<a\s+[^>]*?href\s*=\s*["\'])([^"\']+)(["\'][^>]*?>)/i',
			static function ( array $matches ): string {
				$prefix = $matches[1];
				$url    = trim( $matches[2] );
				$suffix = $matches[3];

				if ( '' === $url ) {
					return $matches[0];
				}

				// Se ha già un protocollo/schema (es. http:, https:, mailto:, tel:, ecc.) non toccare.
				if ( preg_match( '/^[a-z][a-z0-9+.-]*:/i', $url ) ) {
					return $matches[0];
				}

				// Se è un link relativo (/nomecartella/immagine.jpg), ancora (#), query (?) o path (./, ../), non toccare.
				if ( preg_match( '/^[\/#!.?]/', $url ) ) {
					return $matches[0];
				}

				return $prefix . 'https://' . $url . $suffix;
			},
			$content
		);
	}

	/**
	 * Converte eventuali parametri temporali (t= o start= in secondi o h/m/s) negli iframe
	 * di YouTube salvati nell'articolo nel parametro start=SECONDI supportato dal player embed,
	 * garantendo che il video parta sempre dal minuto specificato sul frontend del sito.
	 */
	public function normalize_video_embeds_on_save( string $content ): string {
		if ( empty( $content ) || false === strpos( $content, 'youtube' ) ) {
			return $content;
		}

		return (string) preg_replace_callback(
			'/(<iframe\s+[^>]*?src=["\'])([^"\']+)(["\'][^>]*?>)/i',
			array( $this, 'normalize_single_iframe_src' ),
			$content
		);
	}

	/**
	 * Callback per normalizzare il sorgente di un singolo iframe YouTube.
	 */
	public function normalize_single_iframe_src( array $matches ): string {
		$prefix = $matches[1];
		$src    = $matches[2];
		$suffix = $matches[3];

		if ( ! preg_match( '/(?:youtube(?:-nocookie)?\.com\/embed\/|youtu\.be\/)/i', $src ) ) {
			return $matches[0];
		}

		if ( preg_match( '/[?&#](?:t|start)=([a-zA-Z0-9]+)/i', $src, $t_match ) ) {
			$time_raw = strtolower( $t_match[1] );
			$seconds  = $this->parse_time_to_seconds( $time_raw );
			if ( $seconds > 0 ) {
				$hash_pos    = strpos( $src, '#' );
				$base_src    = ( false === $hash_pos ) ? $src : substr( $src, 0, $hash_pos );
				$hash_part   = ( false === $hash_pos ) ? '' : substr( $src, $hash_pos );
				$cleaned_src = preg_replace( '/([?&])(?:t|start)=[a-zA-Z0-9]+(&?)/i', '$1', $base_src );
				$cleaned_src = rtrim( (string) $cleaned_src, '?&' );
				$cleaned_src = str_replace( array( '?&', '&&' ), array( '?', '&' ), $cleaned_src );
				$delim       = ( false === strpos( $cleaned_src, '?' ) ) ? '?' : '&';
				$new_src     = $cleaned_src . $delim . 'start=' . $seconds . $hash_part;
				return $prefix . $new_src . $suffix;
			}
		}

		return $matches[0];
	}

	/**
	 * Converte stringhe temporali come 2824, 2824s, 47m4s, 1h2m3s in secondi interi.
	 */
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
