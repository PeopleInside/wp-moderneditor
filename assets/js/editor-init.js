/**
 * Inizializzazione di TinyMCE moderno (7 oppure 8, in base alla scelta
 * salvata nelle impostazioni del plugin; caricato da CDN o in locale)
 * in sostituzione dell'editor classico bundlato in WordPress.
 *
 * Si aggancia alle textarea che WordPress avrebbe normalmente trasformato
 * con la propria versione di TinyMCE (di solito #content, o l'id passato
 * a wp_editor()), e le inizializza con la configurazione moderna.
 *
 * Nota: questo file non contiene logica specifica per la major (le
 * opzioni di init usate qui sono stabili tra TinyMCE 7 e 8); la scelta
 * di quale major caricare avviene lato PHP (vedi class-mce-editor.php
 * e class-mce-vendor.php), che determina l'URL CDN o il percorso locale
 * passato a questo script.
 */
( function () {
	'use strict';

	if ( typeof window.tinymce === 'undefined' ) {
		// Il CDN o il bundle locale non si è caricato:
		// meglio lasciare la textarea semplice piuttosto che rompere la pagina.
		return;
	}

	// Alias di sicurezza per compatibilità con script WordPress che usano tinymce.$
	if ( ! window.tinymce.$ && window.jQuery ) {
		window.tinymce.$ = window.jQuery;
	}

	var settings = window.mceModernSettings || {};
	var toolbarPresets = settings.toolbarPresets || {};
	var toolbar = toolbarPresets[ settings.toolbarMode ] || toolbarPresets.extended;

	if ( settings.editorBaseUrl ) {
		tinymce.baseURL = settings.editorBaseUrl;
	}

	/**
	 * Riproduce la logica di wpautop() di WordPress in JavaScript.
	 * Trasforma doppie interruzioni di riga (\n\n) in paragrafi (<p>)
	 * e singole interruzioni di riga (\n) in tag <br />, proteggendo blocchi
	 * preformattati, script, stili, tabelle, iframe, ecc.
	 */
	function wpautop( text, br ) {
		if ( typeof text !== 'string' || ! text ) {
			return '';
		}
		if ( typeof br === 'undefined' ) {
			br = true;
		}

		var trimmed = text.trim();
		if ( trimmed === '' ) {
			return '';
		}

		var preserve = [];
		var preserveIndex = 0;

		// Normalizza i ritorni a capo
		var str = text.replace( /\r\n|\r/g, '\n' );

		// Proteggi i blocchi <script>, <style>, <pre>, <code>, <svg>, <!-- commenti -->
		str = str.replace( /<(script|style|pre|code|svg)[\s\S]*?<\/\1>/gi, function ( match ) {
			var placeholder = '<!--MCE_PRESERVE_' + ( preserveIndex++ ) + '-->';
			preserve.push( { placeholder: placeholder, content: match } );
			return placeholder;
		} );

		str = str.replace( /<!--[\s\S]*?-->/g, function ( match ) {
			var placeholder = '<!--MCE_PRESERVE_' + ( preserveIndex++ ) + '-->';
			preserve.push( { placeholder: placeholder, content: match } );
			return placeholder;
		} );

		var allblocks = '(?:table|thead|tfoot|caption|col|colgroup|tbody|tr|td|th|div|dl|dd|dt|ul|ol|li|pre|form|map|area|blockquote|address|math|style|p|h[1-6]|hr|fieldset|legend|section|article|aside|hgroup|header|footer|nav|figure|figcaption|details|menu|summary)';

		var pees = str.split( /\n\s*\n/ );
		var result = '';

		for ( var i = 0; i < pees.length; i++ ) {
			var chunk = pees[ i ].trim();
			if ( chunk ) {
				var isBlock = new RegExp( '^<' + allblocks + '[\\s/>]', 'i' ).test( chunk );
				if ( ! isBlock ) {
					chunk = '<p>' + chunk + '</p>';
				}
				result += chunk + '\n';
			}
		}

		if ( br ) {
			result = result.replace( /(<p[^>]*>[\s\S]*?<\/p>)/gi, function ( pMatch ) {
				return pMatch.replace( /\n/g, '<br />' );
			} );
		}

		// Se un paragrafo racchiude più di un iframe o video, separali in paragrafi distinti
		result = result.replace( /<p>([\s\S]*?)<\/p>/gi, function ( match, inner ) {
			var iframes = inner.match( /<(?:iframe|video)[\s\S]*?<\/(?:iframe|video)>/gi );
			if ( iframes && iframes.length > 1 ) {
				return iframes.map( function ( f ) { return '<p>' + f + '</p>'; } ).join( '\n' );
			}
			return match;
		} );

		for ( var j = 0; j < preserve.length; j++ ) {
			result = result.replace( preserve[ j ].placeholder, preserve[ j ].content );
		}

		return result.trim();
	}

	function pre_wpautop( content ) {
		if ( typeof content !== 'string' || ! content ) {
			return '';
		}
		var output = content;
		output = output.replace( /<br\s*\/?>\n?/gi, '\n' );
		output = output.replace( /<\/p>\s*<p[^>]*>/gi, '\n\n' );
		output = output.replace( /<p[^>]*>/gi, '' );
		output = output.replace( /<\/p>/gi, '\n\n' );
		return output.trim();
	}

	function decodeEscapedHtml( content ) {
		if ( typeof content !== 'string' || ! content ) {
			return '';
		}

		return content
			.replace( /&lt;/gi, '<' )
			.replace( /&gt;/gi, '>' )
			.replace( /&quot;/gi, '"' )
			.replace( /&#0*39;|&#x0*27;/gi, '\'' )
			.replace( /&amp;/gi, '&' );
	}

	function parseTimeParam( val ) {
		if ( ! val ) return 0;
		val = String( val ).trim().toLowerCase();
		if ( /^\d+s?$/i.test( val ) ) {
			return parseInt( val, 10 );
		}
		var seconds = 0;
		var h = val.match( /(\d+)h/i );
		var m = val.match( /(\d+)m/i );
		var s = val.match( /(\d+)s/i );
		if ( h ) seconds += parseInt( h[1], 10 ) * 3600;
		if ( m ) seconds += parseInt( m[1], 10 ) * 60;
		if ( s ) seconds += parseInt( s[1], 10 );
		return seconds;
	}

	/**
	 * Parametri del player YouTube da conservare quando un URL (watch/embed/youtu.be)
	 * viene convertito in iframe: sottotitoli, lingua, controlli, ecc.
	 */
	var YT_PRESERVED_PARAMS = [
		'cc_load_policy', 'cc_lang_pref', 'hl', 'rel', 'controls', 'modestbranding',
		'iv_load_policy', 'autoplay', 'mute', 'loop', 'playlist', 'end', 'fs',
		'disablekb', 'playsinline', 'color'
	];

	function collectYoutubePlayerParams( u ) {
		var out = [];
		var qIndex = u.indexOf( '?' );
		if ( qIndex === -1 ) return out;
		var query = u.slice( qIndex + 1 ).split( '#' )[0];
		query.split( '&' ).forEach( function ( pair ) {
			var eq = pair.indexOf( '=' );
			var key = ( eq === -1 ? pair : pair.slice( 0, eq ) ).toLowerCase();
			var val = eq === -1 ? '' : pair.slice( eq + 1 );
			if ( YT_PRESERVED_PARAMS.indexOf( key ) !== -1 && /^[a-zA-Z0-9_,.\-]*$/.test( val ) ) {
				out.push( key + '=' + val );
			}
		} );
		return out;
	}

	function parseYoutubeUrl( url ) {
		if ( ! url || typeof url !== 'string' ) return null;
		var u = url.trim();
		var isYtHost = /(?:https?:)?\/\/(?:www\.|m\.)?(?:youtube(?:-nocookie)?\.com|youtu\.be)\//i.test( u );
		if ( ! isYtHost ) return null;

		var videoId = '';
		var shortMatch = u.match( /(?:https?:)?\/\/(?:www\.)?youtu\.be\/([a-zA-Z0-9_-]{11})/i );
		if ( shortMatch ) {
			videoId = shortMatch[1];
		} else {
			var vMatch = u.match( /(?:https?:)?\/\/(?:www\.|m\.)?youtube(?:-nocookie)?\.com\/.*[?&]v=([a-zA-Z0-9_-]{11})/i );
			if ( vMatch ) {
				videoId = vMatch[1];
			} else {
				var embedMatch = u.match( /(?:https?:)?\/\/(?:www\.|m\.)?youtube(?:-nocookie)?\.com\/(?:embed|v|shorts|live)\/([a-zA-Z0-9_-]{11})/i );
				if ( embedMatch && embedMatch[1] !== 'videoseries' ) {
					videoId = embedMatch[1];
				}
			}
		}

		var listMatch = u.match( /[?&#]list=([a-zA-Z0-9_-]+)/i );
		var listId = listMatch ? listMatch[1] : '';

		if ( ! videoId && ! listId ) return null;

		var timeSeconds = 0;
		var tMatch = u.match( /[?&#](?:t|start)=([a-zA-Z0-9]+)/i );
		if ( tMatch ) {
			timeSeconds = parseTimeParam( tMatch[1] );
		}

		var embedUrl = videoId
			? 'https://www.youtube.com/embed/' + videoId
			: 'https://www.youtube.com/embed/videoseries';
		var params = [];
		if ( listId ) {
			params.push( 'list=' + listId );
		}
		if ( timeSeconds > 0 ) {
			params.push( 'start=' + timeSeconds );
		}
		params = params.concat( collectYoutubePlayerParams( u ) );
		if ( params.length > 0 ) {
			embedUrl += '?' + params.join( '&' );
		}

		return {
			videoId: videoId,
			listId: listId,
			isPlaylist: !! listId,
			startSeconds: timeSeconds,
			embedUrl: embedUrl
		};
	}

	function parseVimeoUrl( url ) {
		if ( ! url || typeof url !== 'string' ) return null;
		var u = url.trim();
		var m = u.match( /(?:https?:)?\/\/(?:www\.)?vimeo\.com\/(?:video\/)?([0-9]+)/i );
		if ( ! m ) return null;
		var videoId = m[1];
		var embedUrl = 'https://player.vimeo.com/video/' + videoId;
		var tMatch = u.match( /[?&#]t=([a-zA-Z0-9]+)/i );
		if ( tMatch ) {
			embedUrl += '#t=' + tMatch[1];
		}
		return {
			videoId: videoId,
			embedUrl: embedUrl
		};
	}

	function normalizeYoutubeIframeHtml( html ) {
		if ( ! html || typeof html !== 'string' || ( html.indexOf( 'youtube' ) === -1 && html.indexOf( 'youtu.be' ) === -1 ) ) {
			return html;
		}
		return html.replace( /(<iframe\s+[^>]*?src=["\'])([^"\']+)(["\'][^>]*?>)/gi, function ( match, prefix, src, suffix ) {
			if ( ! /(?:youtube(?:-nocookie)?\.com\/embed\/|youtu\.be\/)/i.test( src ) ) {
				return match;
			}
			var tMatch = src.match( /[?&#](?:t|start)=([a-zA-Z0-9]+)/i );
			if ( tMatch ) {
				var seconds = parseTimeParam( tMatch[1] );
				if ( seconds > 0 ) {
					var hashPos = src.indexOf( '#' );
					var baseSrc = hashPos === -1 ? src : src.slice( 0, hashPos );
					var hashPart = hashPos === -1 ? '' : src.slice( hashPos );
					var cleaned = baseSrc.replace( /([?&])(?:t|start)=[a-zA-Z0-9]+(&?)/i, '$1' );
					cleaned = cleaned.replace( /[?&]$/, '' );
					cleaned = cleaned.replace( /\?&|&&/, '&' );
					var delim = cleaned.indexOf( '?' ) === -1 ? '?' : '&';
					return prefix + cleaned + delim + 'start=' + seconds + hashPart + suffix;
				}
			}
			return match;
		} );
	}

	function separateMultipleIframesInHtml( html ) {
		if ( ! html || typeof html !== 'string' || ( html.indexOf( '<iframe' ) === -1 && html.indexOf( '<video' ) === -1 ) ) {
			return html;
		}
		// Se un paragrafo racchiude più di un iframe o video, separali preservando attributi (style di allineamento, class, ecc.)
		return html.replace( /<p(\s+[^>]*)?>([\s\S]*?)<\/p>/gi, function ( match, pAttrs, inner ) {
			var iframes = inner.match( /<(?:iframe|video)[\s\S]*?<\/(?:iframe|video)>/gi );
			if ( iframes && iframes.length > 1 ) {
				var attrs = pAttrs || '';
				return iframes.map( function ( f ) {
					return '<p' + attrs + '>' + f + '</p>';
				} ).join( '\n' );
			}
			return match;
		} );
	}

	// Espone window.switchEditors per compatibilità con WordPress e plugin terzi
	if ( typeof window.switchEditors === 'undefined' ) {
		window.switchEditors = {
			wpautop: wpautop,
			pre_wpautop: pre_wpautop,
			_wpautop: wpautop,
			_wptexturize: function ( text ) { return text; },
			go: function ( id, mode ) {
				var ed = window.tinymce ? window.tinymce.get( id ) : null;
				var el = document.getElementById( id );
				if ( mode === 'html' || mode === 'text' ) {
					if ( ed ) {
						if ( el ) {
							el.value = pre_wpautop( ed.getContent() );
						}
						ed.hide();
					}
				} else {
					if ( ed ) {
						if ( el ) {
							var val = el.value;
							if ( val && typeof val === 'string' && val.indexOf( '\n' ) !== -1 ) {
								var hasBlock = /<\/?(?:table|thead|tfoot|caption|col|colgroup|tbody|tr|td|th|div|dl|dd|dt|ul|ol|li|pre|form|map|area|blockquote|address|math|style|p|h[1-6]|hr|fieldset|legend|section|article|aside|hgroup|header|footer|nav|figure|figcaption|details|menu|summary)/i.test( val );
								if ( ! hasBlock ) {
									val = wpautop( val );
								}
							}
							el.value = val;
							ed.setContent( val );
						}
						ed.show();
					}
				}
			}
		};
	} else {
		if ( typeof window.switchEditors.wpautop !== 'function' ) {
			window.switchEditors.wpautop = wpautop;
		}
		if ( typeof window.switchEditors.pre_wpautop !== 'function' ) {
			window.switchEditors.pre_wpautop = pre_wpautop;
		}
	}

	/**
	 * Determina skin e content_css in base alla preferenza salvata
	 * ('system' | 'light' | 'dark'), con supporto al cambio live
	 * se l'utente cambia tema del sistema operativo mentre la pagina è aperta.
	 */
	function resolveTheme() {
		var prefersDark = window.matchMedia &&
			window.matchMedia( '(prefers-color-scheme: dark)' ).matches;

		var isDark;
		if ( settings.darkMode === 'dark' ) {
			isDark = true;
		} else if ( settings.darkMode === 'light' ) {
			isDark = false;
		} else {
			isDark = !! prefersDark;
		}

		return {
			skin: isDark ? 'oxide-dark' : 'oxide',
			content_css: isDark ? 'dark' : 'default',
		};
	}

	function isWpAdminShellDark() {
		try {
			var selectors = [ '.interface-interface-skeleton', '.edit-post-header', '.editor-header', '#wpwrap', 'body' ];
			for ( var i = 0; i < selectors.length; i++ ) {
				var el = document.querySelector( selectors[ i ] );
				if ( ! el ) continue;
				var cs = window.getComputedStyle( el );
				var parsed = parseCssColorStr( cs ? cs.backgroundColor : '' );
				if ( parsed && parsed.a > 0.25 && relativeLuminance( parsed ) < 0.28 ) {
					return true;
				}
			}
		} catch ( e ) {}
		return false;
	}

	function syncBodyDarkModeClass() {
		var isDark = resolveTheme().skin === 'oxide-dark' || isWpAdminShellDark();
		if ( document.documentElement && document.documentElement.classList ) {
			document.documentElement.classList.toggle( 'mce-dark-mode-active', isDark );
		}
		if ( document.body && document.body.classList ) {
			document.body.classList.toggle( 'mce-dark-mode-active', isDark );
		}
	}

	syncBodyDarkModeClass();

	var modernPlugins = [
		'advlist', 'autolink', 'lists', 'link', 'image', 'charmap',
		'preview', 'searchreplace', 'visualblocks', 'code', 'fullscreen',
		'insertdatetime', 'media', 'table', 'wordcount', 'emoticons',
		'wpembedpreview', 'anchor'
	];

	var legacyPluginsToRemove = [
		'wpeditimage', 'wpgallery', 'wpemoji', 'wpdialogs', 'wplink',
		'wpview', 'colorpicker', 'textcolor', 'wordpress', 'wpautoresize',
		'wptextpattern', 'tabfocus', 'hr', 'paste', 'contextmenu', 'spellchecker'
	];

	// Registra il plugin 'anchor' localmente se non presente nel bundle vendor (evita 404 su TinyMCE 7/8 locale)
	if (
		typeof tinymce !== 'undefined' &&
		tinymce.PluginManager &&
		settings.editorBaseUrl &&
		settings.editorBaseUrl.indexOf( '/assets/vendor/tinymce/' ) !== -1 &&
		typeof tinymce.PluginManager.get === 'function' &&
		! tinymce.PluginManager.get( 'anchor' )
	) {
		try {
			tinymce.PluginManager.add( 'anchor', function ( ed ) {
				var it = settings.isItalian !== undefined ? !! settings.isItalian : ( ( document.documentElement.lang || navigator.language || '' ).toLowerCase().indexOf( 'it' ) === 0 );
				if ( ed.ui && ed.ui.registry ) {
					ed.ui.registry.addButton( 'anchor', {
						icon: 'bookmark',
						tooltip: it ? 'Inserisci / modifica ancora' : 'Insert / edit anchor',
						onAction: function () {
							openAnchorManager( ed, { tab: 'create' } );
						}
					} );
					ed.ui.registry.addMenuItem( 'anchor', {
						text: it ? 'Ancora...' : 'Anchor...',
						icon: 'bookmark',
						onAction: function () {
							openAnchorManager( ed, { tab: 'create' } );
						}
					} );
				}
				ed.addCommand( 'mceAnchor', function () {
					openAnchorManager( ed, { tab: 'create' } );
				} );
			} );
		} catch ( errAnchorPlugin ) {}
	}

	/**
	 * Gestione e memorizzazione persistente dell'ultima preferenza per il vincolo
	 * delle proporzioni (icona lucchetto) nei dialog di inserimento/modifica Media e Immagini di TinyMCE.
	 */
	var MCE_LOCK_STORAGE_KEY = 'mce_media_constrain_proportions';

	function isLockActive( btn ) {
		if ( ! btn ) return false;
		var ariaPressed = btn.getAttribute( 'aria-pressed' );
		if ( ariaPressed === 'true' ) return true;
		if ( ariaPressed === 'false' ) return false;
		if ( btn.classList.contains( 'tox-button--active' ) ) return true;
		if ( btn.classList.contains( 'tox-lock--locked' ) ) return true;
		if ( btn.classList.contains( 'tox-lock--unlocked' ) ) return false;
		return true;
	}

	function checkAndApplyLockPref( btn ) {
		if ( ! btn || btn.dataset.mceLockPrefHandled === '1' ) {
			return;
		}
		btn.dataset.mceLockPrefHandled = '1';

		var savedPref = null;
		try {
			savedPref = localStorage.getItem( MCE_LOCK_STORAGE_KEY );
		} catch ( e ) {}

		// Se l'utente ha precedentemente scelto di disattivare il lucchetto ('false')
		if ( savedPref === 'false' ) {
			if ( isLockActive( btn ) ) {
				window.setTimeout( function () {
					if ( isLockActive( btn ) ) {
						btn.click();
					}
				}, 30 );
			}
		} else if ( savedPref === 'true' ) {
			if ( ! isLockActive( btn ) ) {
				window.setTimeout( function () {
					if ( ! isLockActive( btn ) ) {
						btn.click();
					}
				}, 30 );
			}
		}

		// Memorizza l'ultima scelta ogni volta che l'utente clicca il lucchetto
		btn.addEventListener( 'click', function () {
			window.setTimeout( function () {
				var currentLocked = isLockActive( btn );
				try {
					localStorage.setItem( MCE_LOCK_STORAGE_KEY, currentLocked ? 'true' : 'false' );
				} catch ( err ) {}
			}, 60 );
		} );
	}

	function scanForLockButtons( root ) {
		if ( ! root ) root = document;
		var selectors = [
			'button.tox-lock',
			'button[aria-label*="proportions" i]',
			'button[aria-label*="proporzioni" i]',
			'button[aria-label*="aspect" i]',
			'button[aria-label*="lock" i]',
			'button[aria-label*="lucchetto" i]',
			'.tox-form__controls-h-stacked button.tox-button--icon'
		];
		var buttons = root.querySelectorAll( selectors.join( ',' ) );
		Array.prototype.forEach.call( buttons, function ( btn ) {
			var parentGroup = btn.closest( '.tox-form__controls-h-stacked, .tox-form__group, .tox-dialog' );
			if ( parentGroup ) {
				checkAndApplyLockPref( btn );
			}
		} );
	}

	/**
	 * Protegge e sincronizza gli editor durante il salvataggio o l'aggiornamento
	 * dell'articolo (es. clic su 'Aggiorna', 'Pubblica', 'Salva bozza' o submit del form #post).
	 * Rimuove i falsi allarmi di 'modifiche non salvate' (beforeunload) di WordPress.
	 */
	function bindSaveAndSubmitGuards( editor ) {
		var targetEl = typeof editor.getElement === 'function' ? editor.getElement() : null;
		var form = targetEl && targetEl.form ? targetEl.form : document.getElementById( 'post' );

		function onSaveOrSubmit() {
			syncTargetElement( editor );
			if ( typeof editor.setDirty === 'function' ) {
				editor.setDirty( false );
			}
			if ( typeof editor.isNotDirty !== 'undefined' ) {
				editor.isNotDirty = true;
			}
			if ( typeof editor.save === 'function' ) {
				try {
					editor.save();
				} catch ( e ) {}
			}

			// Sincronizza e pulisce lo stato dirty anche per tutti gli altri editor
			if ( window.tinymce && window.tinymce.editors ) {
				window.tinymce.editors.forEach( function ( ed ) {
					if ( ed ) {
						syncTargetElement( ed );
						if ( typeof ed.setDirty === 'function' ) {
							ed.setDirty( false );
						}
						if ( typeof ed.isNotDirty !== 'undefined' ) {
							ed.isNotDirty = true;
						}
						if ( typeof ed.save === 'function' ) {
							try {
								ed.save();
							} catch ( errSave ) {}
						}
					}
				} );
			}

			// Disattiva il prompt di conferma di navigazione
			window.onbeforeunload = null;
			if ( window.jQuery ) {
				try {
					window.jQuery( window ).off( 'beforeunload.edit-post beforeunload' );
				} catch ( errJq ) {}
			}

			// Aggiorna lo stato di wp.autosave per evitare controlli disallineati
			if ( window.wp && window.wp.autosave ) {
				try {
					if ( typeof window.wp.autosave.getCompareString === 'function' ) {
						window.wp.autosave.initialCompareString = window.wp.autosave.getCompareString();
					}
					if ( window.wp.autosave.local && typeof window.wp.autosave.local.save === 'function' ) {
						window.wp.autosave.local.save();
					}
				} catch ( errAs ) {}
			}
		}

		if ( form && form.dataset.mceSaveGuarded !== '1' ) {
			form.dataset.mceSaveGuarded = '1';
			form.addEventListener( 'submit', onSaveOrSubmit, true );
		}

		var submitButtons = document.querySelectorAll( '#publish, #save-post, #post-preview, input[name="save"], input[name="publish"], button[type="submit"], input[type="submit"], .editor-post-publish-button, .editor-post-save-draft, .editor-post-preview, .editor-preview-dropdown__toggle' );
		Array.prototype.forEach.call( submitButtons, function ( btn ) {
			if ( btn.dataset.mceSaveGuarded !== '1' ) {
				btn.dataset.mceSaveGuarded = '1';
				btn.addEventListener( 'click', onSaveOrSubmit, true );
			}
		} );
	}

	function sanitizePlugins( plugins ) {
		var list = [];
		if ( typeof plugins === 'string' ) {
			list = plugins.split( /[,\s]+/ );
		} else if ( Array.isArray( plugins ) ) {
			list = plugins;
		}

		var filtered = list.filter( function ( p ) {
			return p && legacyPluginsToRemove.indexOf( p ) === -1;
		} );

		modernPlugins.forEach( function ( p ) {
			if ( filtered.indexOf( p ) === -1 ) {
				filtered.push( p );
			}
		} );

		return filtered.join( ' ' );
	}

	function sanitizeConfig( userConfig ) {
		syncBodyDarkModeClass();
		var theme = resolveTheme();
		var editorHeight = settings.editorHeight ? parseInt( settings.editorHeight, 10 ) : 600;
		if ( isNaN( editorHeight ) || editorHeight < 100 ) {
			editorHeight = 600;
		}

		var config = Object.assign( {}, userConfig );

		// Rimuove parametri e toolbar legacy di WordPress / TinyMCE 4 che corrompono il layout in TinyMCE 7/8
		delete config.toolbar1;
		delete config.toolbar2;
		delete config.toolbar3;
		delete config.toolbar4;
		delete config.wp_autoresize_on;
		delete config.wp_keep_scroll_position;
		delete config.wp_shortcut_labels;

		config.add_unload_trigger = false;
		config.license_key = 'gpl';
		config.theme = 'silver';
		config.skin = theme.skin;
		if ( userConfig.inline && userConfig.content_css === false ) {
			config.content_css = false;
		} else {
			config.content_css = theme.content_css;
		}
		config.language = settings.language || 'en';
		if ( settings.languageUrl ) {
			config.language_url = settings.languageUrl;
		}

		if ( settings.editorBaseUrl ) {
			config.base_url = settings.editorBaseUrl;
		}

		config.suffix = '.min';
		config.browser_spellcheck = true;
		config.contextmenu = false;
		config.entity_encoding = 'raw';
		config.forced_root_block = 'p';
		config.keep_styles = true;
		config.remove_trailing_brs = false;
		config.end_container_on_empty_block = true;
		config.pad_empty_with_br = true;
		config.media_live_embeds = true;
		config.allow_html_in_named_anchor = true;
		config.extended_valid_elements = 'iframe[*],video[*],audio[*],source[*],track[*],p[style|class|id|align],+span[style|class|id],img[*],figure[*],figcaption[*],+a[id|name|href|target|rel|title|class|style]';
		config.custom_elements = '~iframe';

		config.media_url_resolver = function ( data, resolve ) {
			return new Promise( function ( res ) {
				try {
					var url = ( data && data.url ? data.url : '' ).trim();
					if ( ! url ) {
						if ( typeof resolve === 'function' ) {
							resolve( { html: '' } );
						}
						res( { html: '' } );
						return;
					}

					var ytInfo = parseYoutubeUrl( url );
					if ( ytInfo ) {
						var iframeHtml = '<iframe src="' + ytInfo.embedUrl + '" width="560" height="314" allowfullscreen="allowfullscreen"></iframe>';
						var ytResult = { html: iframeHtml };
						if ( typeof resolve === 'function' ) {
							resolve( ytResult );
						}
						res( ytResult );
						return;
					}

					var vimeoInfo = parseVimeoUrl( url );
					if ( vimeoInfo ) {
						var vimeoHtml = '<iframe src="' + vimeoInfo.embedUrl + '" width="560" height="314" allowfullscreen="allowfullscreen"></iframe>';
						var vimeoResult = { html: vimeoHtml };
						if ( typeof resolve === 'function' ) {
							resolve( vimeoResult );
						}
						res( vimeoResult );
						return;
					}

					if ( settings.oembedProxyUrl && /^https?:\/\//i.test( url ) ) {
						var endpoint = settings.oembedProxyUrl +
							'?url=' + encodeURIComponent( url ) +
							( settings.postId ? '&post_id=' + encodeURIComponent( settings.postId ) : '' );

						fetch( endpoint, {
							headers: { 'X-WP-Nonce': settings.restNonce || '' },
							credentials: 'same-origin'
						} )
							.then( function ( response ) {
								if ( ! response.ok ) {
									return null;
								}
								return response.json();
							} )
							.then( function ( oembedData ) {
								var oembedHtml = ( oembedData && oembedData.html ) ? oembedData.html : '';
								var oembedResult = { html: oembedHtml };
								if ( typeof resolve === 'function' ) {
									resolve( oembedResult );
								}
								res( oembedResult );
							} )
							.catch( function () {
								var emptyResult = { html: '' };
								if ( typeof resolve === 'function' ) {
									resolve( emptyResult );
								}
								res( emptyResult );
							} );
						return;
					}

					var defaultResult = { html: '' };
					if ( typeof resolve === 'function' ) {
						resolve( defaultResult );
					}
					res( defaultResult );
				} catch ( err ) {
					var fallbackErr = { html: '' };
					if ( typeof resolve === 'function' ) {
						resolve( fallbackErr );
					}
					res( fallbackErr );
				}
			} );
		};


		var isIt = settings.isItalian !== undefined ? !! settings.isItalian : ( ( document.documentElement.lang || navigator.language || '' ).toLowerCase().indexOf( 'it' ) === 0 );

		config.image_advtab = true;
		config.image_caption = true;
		config.image_class_list = [
			{ title: isIt ? 'Nessun allineamento' : 'None', value: 'alignnone' },
			{ title: isIt ? 'Allinea a sinistra (testo a destra)' : 'Align left (wrap text)', value: 'alignleft' },
			{ title: isIt ? 'Allinea a destra (testo a sinistra)' : 'Align right (wrap text)', value: 'alignright' },
			{ title: isIt ? 'Al centro' : 'Align center', value: 'aligncenter' }
		];

		// Imposta formattazione pulita per i menu a tendina di Carattere e Dimensione carattere
		var defaultFontFamilies =
			'System Font=-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Oxygen-Sans,Ubuntu,Cantarell,"Helvetica Neue",sans-serif; ' +
			'Manrope=Manrope,sans-serif; ' +
			'Inter=Inter,sans-serif; ' +
			'Roboto=Roboto,sans-serif; ' +
			'Open Sans="Open Sans",sans-serif; ' +
			'Lato=Lato,sans-serif; ' +
			'Montserrat=Montserrat,sans-serif; ' +
			'Poppins=Poppins,sans-serif; ' +
			'Playfair Display="Playfair Display",serif; ' +
			'Merriweather=Merriweather,serif; ' +
			'Arial=arial,helvetica,sans-serif; ' +
			'Arial Black=arial black,avant garde; ' +
			'Book Antiqua=book antiqua,palatino; ' +
			'Comic Sans MS=comic sans ms,sans-serif; ' +
			'Courier New=courier new,courier; ' +
			'Georgia=georgia,palatino; ' +
			'Helvetica=helvetica,sans-serif; ' +
			'Impact=impact,chicago; ' +
			'Tahoma=tahoma,arial,helvetica,sans-serif; ' +
			'Times New Roman=times new roman,times; ' +
			'Trebuchet MS=trebuchet ms,geneva; ' +
			'Verdana=verdana,geneva';

		var defaultFontSizes = '8pt 10pt 12pt 14pt 16pt 18pt 20pt 24pt 30pt 36pt 48pt';

		config.font_family_formats = userConfig.font_family_formats || userConfig.fontselect_formats || defaultFontFamilies;
		config.font_size_formats = userConfig.font_size_formats || userConfig.fontsize_formats || defaultFontSizes;
		config.fontsize_formats = config.font_size_formats;
		config.font_size_input_default_unit = 'pt';

		if ( settings.enableMenubar ) {
			config.menubar = ( typeof userConfig.menubar === 'string' && userConfig.menubar ) ? userConfig.menubar : 'file edit view insert format tools table';
			config.menu = {
				file: { title: 'File', items: 'newdocument restoredraft | preview | print' },
				edit: { title: 'Edit', items: 'undo redo | cut copy paste pastetext | selectall | searchreplace find_anchors' },
				view: { title: 'View', items: 'code | visualaid visualchars visualblocks | preview fullscreen' },
				insert: { title: 'Insert', items: 'wp_add_media | image media link link_anchor anchor find_anchors | table | charmap emoticons | hr insertdatetime' },
				format: { title: 'Format', items: 'bold italic underline strikethrough superscript subscript codeformat | blocks fontfamily fontsize align lineheight | forecolor backcolor | removeformat' },
				tools: { title: 'Tools', items: 'code wordcount' },
				table: { title: 'Table', items: 'inserttable | cell row column | tableprops deletetable' }
			};
		} else {
			config.menubar = false;
		}

		var rawToolbar = userConfig.toolbar || toolbar;
		if ( typeof rawToolbar === 'string' ) {
			if ( rawToolbar.indexOf( '\n' ) !== -1 ) {
				config.toolbar = rawToolbar.split( '\n' );
			} else {
				config.toolbar = rawToolbar;
			}
		} else {
			config.toolbar = rawToolbar;
		}
		if ( typeof config.toolbar === 'string' && config.toolbar.trim() && config.toolbar.indexOf( 'link_anchor' ) === -1 ) {
			config.toolbar += ' | link_anchor';
		}
		config.toolbar_mode = 'wrap';
		config.branding = false;
		config.promotion = false;
		config.relative_urls = false;
		config.convert_urls = false;
		config.link_default_protocol = 'https';
		config.link_assume_external_targets = 'https';

		var isDarkContentTheme = theme.skin === 'oxide-dark';
		var playlistBorderColor = isDarkContentTheme ? 'rgba(30, 64, 175, 0.55)' : 'rgba(30, 58, 138, 0.32)';
		var playlistBgColor = isDarkContentTheme ? 'rgba(15, 23, 42, 0.42)' : 'rgba(239, 246, 255, 0.6)';

		config.content_style =
			'.wp-embed-preview-block { margin: 1em 0; border: 1px dashed currentColor; opacity: 0.92; border-radius: 6px; padding: 6px; overflow: visible; } ' +
			'.wp-embed-preview-block[data-wp-embed-playlist="1"] { opacity: 1; border: 1px solid ' + playlistBorderColor + '; border-left: 3px solid #1d4ed8; background: ' + playlistBgColor + '; padding: 8px; } ' +
			'.wp-embed-playlist-badge, .mce-yt-editor-playlist-badge { display: inline-flex; align-items: center; gap: 6px; margin: 0 0 8px 0; padding: 4px 10px; border-radius: 6px; border: 1px solid rgba(30,64,175,0.45); border-left: 3px solid #1d4ed8; background: #0f172a; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 12px; line-height: 1.35; font-weight: 600; user-select: none; } ' +
			'.mce-preview-object .mce-yt-editor-playlist-badge { position: relative; z-index: 3; display: inline-flex; margin: 0 0 6px 0; } ' +
			'.wp-embed-playlist-badge__icon { color: #60a5fa; font-size: 13px; } ' +
			'.wp-embed-playlist-badge__sep { opacity: 0.5; } ' +
			'.wp-embed-playlist-badge__sub { font-weight: 400; color: #93c5fd; } ' +
			'.wp-embed-preview-block iframe { max-width: 100%; display: block; } ' +
			'.mce-preview-object[data-mce-p-src*="list="], .mce-preview-object[data-mce-p-src*="videoseries"], .mce-preview-object[data-mce-p-src*="listType=playlist"], .mce-preview-object[data-mce-yt-playlist="1"] { position: relative; display: inline-flex; flex-direction: column; align-items: flex-start; border: 1px solid ' + playlistBorderColor + ' !important; border-left: 3px solid #1d4ed8 !important; border-radius: 6px; padding: 6px; background: ' + playlistBgColor + '; } ' +
			'iframe[data-mce-yt-playlist="1"], iframe[src*="list="], iframe[src*="videoseries"], iframe[src*="listType=playlist"] { border: 1px solid ' + playlistBorderColor + '; border-left: 3px solid #1d4ed8; border-radius: 4px; } ' +
			'img.alignleft, .alignleft { float: left !important; margin: 0.5em 1.5em 0.5em 0 !important; max-width: 100%; height: auto; } ' +
			'img.alignright, .alignright { float: right !important; margin: 0.5em 0 0.5em 1.5em !important; max-width: 100%; height: auto; } ' +
			'img.aligncenter, .aligncenter { display: block !important; margin-left: auto !important; margin-right: auto !important; clear: both !important; max-width: 100%; height: auto; float: none !important; } ' +
			'img.alignnone, .alignnone { float: none; margin: 0.5em 0; } ' +
			'figure.alignleft { float: left !important; margin: 0.5em 1.5em 0.5em 0 !important; } ' +
			'figure.alignright { float: right !important; margin: 0.5em 0 0.5em 1.5em !important; } ' +
			'figure.aligncenter { display: block !important; margin-left: auto !important; margin-right: auto !important; clear: both !important; float: none !important; } ' +
			'.mce-preview-object.alignleft, iframe.alignleft { float: left !important; margin: 0.5em 1.5em 0.5em 0 !important; } ' +
			'.mce-preview-object.alignright, iframe.alignright { float: right !important; margin: 0.5em 0 0.5em 1.5em !important; } ' +
			'.mce-preview-object.aligncenter, iframe.aligncenter { display: block !important; margin-left: auto !important; margin-right: auto !important; clear: both !important; } ' +
			buildAnchorVisualCss( isDarkContentTheme, false );

		config.plugins = sanitizePlugins( userConfig.plugins );

		if ( settings.embedPreviewPluginUrl ) {
			config.external_plugins = Object.assign( {}, userConfig.external_plugins || {}, {
				wpembedpreview: settings.embedPreviewPluginUrl
			} );
		}

		if ( ! config.inline && ! config.height && ! config.auto_focus ) {
			config.height = editorHeight;
		}

		var originalUrlConverter = userConfig.urlconverter_callback;
		config.urlconverter_callback = function ( url, node, on_save, name ) {
			if ( name === 'href' && url && typeof url === 'string' ) {
				var trimmed = url.trim();
				if ( trimmed && ! /^[a-z][a-z0-9+.-]*:/i.test( trimmed ) && ! /^[\/#!.?]/i.test( trimmed ) ) {
					return 'https://' + trimmed;
				}
			}
			if ( typeof originalUrlConverter === 'function' ) {
				return originalUrlConverter( url, node, on_save, name );
			}
			return url;
		};

		var originalPastePostprocess = userConfig.paste_postprocess;
		config.paste_postprocess = function ( plugin, args ) {
			if ( args && args.node ) {
				// Normalizza eventuali tag <div> non stilati in <p> per coerenza semantica
				var divs = args.node.querySelectorAll( 'div' );
				Array.prototype.forEach.call( divs, function ( div ) {
					if ( ! div.className && ! div.id && ( ! div.style.cssText || div.style.cssText.trim() === '' ) ) {
						var p = document.createElement( 'p' );
						while ( div.firstChild ) {
							p.appendChild( div.firstChild );
						}
						if ( div.parentNode ) {
							div.parentNode.replaceChild( p, div );
						}
					}
				} );

				// Normalizza i link senza schema in HTTPS
				var links = args.node.querySelectorAll( 'a[href]' );
				Array.prototype.forEach.call( links, function ( link ) {
					var href = ( link.getAttribute( 'href' ) || '' ).trim();
					if ( href && ! /^[a-z][a-z0-9+.-]*:/i.test( href ) && ! /^[\/#!.?]/i.test( href ) ) {
						link.setAttribute( 'href', 'https://' + href );
					}
				} );
			}

			if ( typeof originalPastePostprocess === 'function' ) {
				originalPastePostprocess( plugin, args );
			}
		};

	function openWpMediaFrame( editor ) {
		var isIt = settings.isItalian !== undefined ? !! settings.isItalian : ( ( document.documentElement.lang || navigator.language || '' ).toLowerCase().indexOf( 'it' ) === 0 );
		if ( typeof window.wp !== 'undefined' && window.wp.media ) {
			var frame = window.wp.media( {
				title: isIt ? 'Seleziona o carica file multimediale' : 'Select or upload media',
				button: { text: isIt ? 'Inserisci nell\'articolo' : 'Insert into post' },
				multiple: true
			} );

			frame.on( 'select', function () {
				var selection = frame.state().get( 'selection' );
				selection.each( function ( attachmentModel ) {
					var attachment = attachmentModel.toJSON();
					if ( attachment && attachment.url ) {
						if ( attachment.type === 'image' ) {
							var alt = attachment.alt || attachment.title || '';
							var display = {};
							try {
								if ( frame.state().display ) {
									display = frame.state().display( attachmentModel ).toJSON();
								}
							} catch ( errDisplay ) {}

							var align = ( display.align || attachment.align || 'none' ).toLowerCase();
							var size = display.size || 'full';
							var imgUrl = attachment.url;
							var width = attachment.width;
							var height = attachment.height;

							if ( attachment.sizes && attachment.sizes[ size ] ) {
								imgUrl = attachment.sizes[ size ].url;
								width = attachment.sizes[ size ].width;
								height = attachment.sizes[ size ].height;
							}

							var classNames = [];
							var inlineStyles = [];

							if ( align === 'left' ) {
								classNames.push( 'alignleft' );
								inlineStyles.push( 'float: left', 'margin: 0.5em 1.5em 0.5em 0', 'max-width: 100%', 'height: auto' );
							} else if ( align === 'right' ) {
								classNames.push( 'alignright' );
								inlineStyles.push( 'float: right', 'margin: 0.5em 0 0.5em 1.5em', 'max-width: 100%', 'height: auto' );
							} else if ( align === 'center' ) {
								classNames.push( 'aligncenter' );
								inlineStyles.push( 'display: block', 'margin-left: auto', 'margin-right: auto', 'clear: both', 'max-width: 100%', 'height: auto' );
							} else {
								classNames.push( 'alignnone' );
							}

							var classAttr = classNames.length ? ' class="' + classNames.join( ' ' ) + '"' : '';
							var styleAttr = inlineStyles.length ? ' style="' + inlineStyles.join( '; ' ) + ';"' : '';
							var imgHtml = '<img src="' + imgUrl + '" alt="' + alt + '"' + classAttr + styleAttr;
							if ( width ) {
								imgHtml += ' width="' + width + '"';
							}
							if ( height ) {
								imgHtml += ' height="' + height + '"';
							}
							imgHtml += ' />';

							// Per allineamento sinistro o destro, inserisce l'immagine seguita da uno spazio
							// in modo che l'utente possa subito iniziare a digitare il testo a lato dell'immagine
							if ( align === 'left' || align === 'right' ) {
								editor.insertContent( imgHtml + '&nbsp;' );
							} else {
								editor.insertContent( imgHtml );
							}
						} else if ( attachment.type === 'video' ) {
							editor.insertContent( '<video controls src="' + attachment.url + '"></video>' );
						} else if ( attachment.type === 'audio' ) {
							editor.insertContent( '<audio controls src="' + attachment.url + '"></audio>' );
						} else {
							var label = attachment.title || attachment.filename || 'File';
							editor.insertContent( '<a href="' + attachment.url + '">' + label + '</a>' );
						}
					}
				} );
			} );

			frame.open();
		} else {
			editor.execCommand( 'mceImage' );
		}
	}

	function buildAnchorVisualCss( isDark, forInlineScope ) {
		var anchorBadgeBg = isDark ? 'rgba(245, 158, 11, 0.22)' : '#fef3c7';
		var anchorBadgeText = isDark ? '#fcd34d' : '#92400e';
		var anchorBadgeBorder = isDark ? '#f59e0b' : '#d97706';
		var anchorBlockOutline = isDark ? 'rgba(245, 158, 11, 0.5)' : 'rgba(217, 119, 6, 0.45)';
		var anchorFlashBg = isDark ? 'rgba(245, 158, 11, 0.28)' : 'rgba(254, 243, 199, 0.9)';
		var scopes = forInlineScope
			? [ '.mce-content-body:not(.mce-hide-anchor-badges)', '.wp-block-freeform:not(.mce-hide-anchor-badges)' ]
			: [ 'body:not(.mce-hide-anchor-badges)' ];
		var anchorExcluded = ':not([id="tinymce"]):not([id="mce-content-body"]):not([id^="mce"]):not([id^="wp-"]):not([id^="editor-"]):not([id^="block-"]):not([data-mce-bogus]):not([data-mce-fragment]):not([data-block])';

		var boxSelectors = [];
		var idBeforeSelectors = [];
		var idEmptyBeforeSelectors = [];
		var nameBeforeSelectors = [];
		var blockOutlineSelectors = [];
		var blockAfterSelectors = [];
		var hashLinkSelectors = [];

		scopes.forEach( function ( scope ) {
			boxSelectors.push(
				scope + ' .mce-item-anchor',
				scope + ' a.mce-item-anchor',
				scope + ' a[id]:not([href])',
				scope + ' a[id][href=""]',
				scope + ' a[name]:not([href])',
				scope + ' a[name][href=""]',
				scope + ' span.mce-item-anchor'
			);
			idBeforeSelectors.push(
				scope + ' a.mce-item-anchor[id]::before',
				scope + ' a[id]:not([href])::before',
				scope + ' a[id][href=""]::before',
				scope + ' span.mce-item-anchor[id]::before',
				scope + ' span[id]' + anchorExcluded + '::before'
			);
			idEmptyBeforeSelectors.push(
				scope + ' a.mce-item-anchor[id]:empty::before',
				scope + ' a[id]:not([href]):empty::before',
				scope + ' a[id][href=""]:empty::before',
				scope + ' span.mce-item-anchor[id]:empty::before',
				scope + ' span[id]' + anchorExcluded + ':empty::before'
			);
			nameBeforeSelectors.push(
				scope + ' a.mce-item-anchor:not([id])[name]::before',
				scope + ' a[name]:not([id]):not([href])::before',
				scope + ' a[name]:not([id])[href=""]::before'
			);
			blockOutlineSelectors.push(
				scope + ' [id]:not(a):not(span)' + anchorExcluded
			);
			blockAfterSelectors.push(
				scope + ' [id]:not(a):not(span):not(img):not(br):not(hr):not(input):not(svg):not(iframe)' + anchorExcluded + '::after'
			);
			hashLinkSelectors.push( scope + ' a[href^="#"]' );
		} );

		var flashScopes = forInlineScope
			? '.mce-content-body .mce-anchor-flash, .wp-block-freeform .mce-anchor-flash'
			: '.mce-anchor-flash';

		return (
			boxSelectors.join( ', ' ) + ' { display: inline-block !important; background-color: ' + anchorBadgeBg + ' !important; border: 1px dashed ' + anchorBadgeBorder + ' !important; border-radius: 4px !important; padding: 1px 6px !important; margin: 0 3px !important; vertical-align: baseline !important; min-width: 18px; min-height: 16px; cursor: pointer !important; text-decoration: none !important; } ' +
			idBeforeSelectors.join( ', ' ) + ' { content: "⚓ #" attr(id) !important; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important; font-size: 11px !important; font-weight: 700 !important; line-height: 1.35 !important; color: ' + anchorBadgeText + ' !important; background-color: ' + anchorBadgeBg + ' !important; border-radius: 3px !important; padding: 0 4px !important; margin-right: 4px !important; display: inline-block !important; vertical-align: middle !important; user-select: none !important; letter-spacing: 0.01em !important; } ' +
			idEmptyBeforeSelectors.join( ', ' ) + ' { margin-right: 0 !important; } ' +
			nameBeforeSelectors.join( ', ' ) + ' { content: "⚓ #" attr(name) !important; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important; font-size: 11px !important; font-weight: 700 !important; line-height: 1.35 !important; color: ' + anchorBadgeText + ' !important; background-color: ' + anchorBadgeBg + ' !important; border-radius: 3px !important; padding: 0 4px !important; margin-right: 4px !important; display: inline-block !important; vertical-align: middle !important; user-select: none !important; } ' +
			blockOutlineSelectors.join( ', ' ) + ' { outline: 1px dashed ' + anchorBlockOutline + ' !important; outline-offset: 2px !important; } ' +
			blockAfterSelectors.join( ', ' ) + ' { content: "⚓ #" attr(id) !important; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important; font-size: 11px !important; font-weight: 700 !important; line-height: 1.35 !important; color: ' + anchorBadgeText + ' !important; background-color: ' + anchorBadgeBg + ' !important; border: 1px dashed ' + anchorBadgeBorder + ' !important; border-radius: 4px !important; padding: 1px 6px !important; margin-left: 6px !important; display: inline-block !important; vertical-align: middle !important; user-select: none !important; } ' +
			hashLinkSelectors.join( ', ' ) + ' { border-bottom: 1px dotted currentColor; } ' +
			'@keyframes mceAnchorFlash { 0%, 100% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0); } 25%, 70% { box-shadow: 0 0 0 5px rgba(245, 158, 11, 0.55); } } ' +
			flashScopes + ' { outline: 2px solid #f59e0b !important; outline-offset: 3px !important; background-color: ' + anchorFlashBg + ' !important; border-radius: 4px !important; animation: mceAnchorFlash 0.9s ease-in-out 3 !important; }'
		);
	}

	function ensureInlineAnchorStyles( editor ) {
		if ( ! editor || typeof editor.getDoc !== 'function' ) {
			return;
		}
		var doc = null;
		try {
			doc = editor.getDoc();
		} catch ( errDoc ) {}
		if ( ! doc || ! doc.head ) {
			return;
		}
		var isDark = resolveTheme().skin === 'oxide-dark';
		var styleEl = doc.getElementById( 'mce-inline-anchor-styles' );
		if ( ! styleEl ) {
			styleEl = doc.createElement( 'style' );
			styleEl.id = 'mce-inline-anchor-styles';
			styleEl.type = 'text/css';
			doc.head.appendChild( styleEl );
		}
		var css = buildAnchorVisualCss( isDark, !! editor.inline );
		if ( styleEl.textContent !== css ) {
			styleEl.textContent = css;
		}
	}

	var MCE_ANCHOR_BADGES_STORAGE_KEY = 'mce_show_anchor_badges';

	function getShowAnchorBadgesPref() {
		try {
			return localStorage.getItem( MCE_ANCHOR_BADGES_STORAGE_KEY ) !== 'false';
		} catch ( e ) {
			return true;
		}
	}

	function setShowAnchorBadgesPref( visible ) {
		try {
			localStorage.setItem( MCE_ANCHOR_BADGES_STORAGE_KEY, visible ? 'true' : 'false' );
		} catch ( e ) {}
	}

	function applyAnchorBadgesVisibility( editor ) {
		if ( ! editor || typeof editor.getBody !== 'function' ) {
			return;
		}
		var body = editor.getBody();
		if ( ! body || ! body.classList ) {
			return;
		}
		if ( getShowAnchorBadgesPref() ) {
			body.classList.remove( 'mce-hide-anchor-badges' );
		} else {
			body.classList.add( 'mce-hide-anchor-badges' );
		}
	}

	function mceCleanTransientAnchorClasses( root ) {
		if ( ! root ) {
			return;
		}
		var cleanNode = function ( el ) {
			if ( ! el || ! el.classList ) {
				return;
			}
			el.classList.remove( 'mce-anchor-flash' );
			el.classList.remove( 'mce-hide-anchor-badges' );
			if ( typeof el.getAttribute === 'function' && el.getAttribute( 'class' ) === '' ) {
				el.removeAttribute( 'class' );
			}
		};
		cleanNode( root );
		if ( typeof root.querySelectorAll === 'function' ) {
			var list = root.querySelectorAll( '.mce-anchor-flash, .mce-hide-anchor-badges' );
			Array.prototype.forEach.call( list, cleanNode );
			var dcList = root.querySelectorAll( '[data-mce-dc]' );
			Array.prototype.forEach.call( dcList, function ( node ) {
				node.removeAttribute( 'data-mce-dc' );
			} );
			var plList = root.querySelectorAll( '[data-mce-yt-playlist]' );
			Array.prototype.forEach.call( plList, function ( node ) {
				node.removeAttribute( 'data-mce-yt-playlist' );
			} );
			var plBadges = root.querySelectorAll( '.mce-yt-editor-playlist-badge' );
			Array.prototype.forEach.call( plBadges, function ( node ) {
				if ( node.parentNode ) {
					node.parentNode.removeChild( node );
				}
			} );
		}
	}

	function parseCssColorStr( str ) {
		if ( ! str || typeof str !== 'string' ) {
			return null;
		}
		var s = str.trim().toLowerCase();
		if ( s === 'transparent' || s === 'none' ) {
			return { r: 0, g: 0, b: 0, a: 0 };
		}
		var m = s.match( /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\/\s]+([\d.]+)%?)?\s*\)$/ );
		if ( ! m ) {
			return null;
		}
		var a = 1;
		if ( m[4] !== undefined ) {
			a = parseFloat( m[4] );
			if ( s.indexOf( '%' ) !== -1 ) {
				a = a / 100;
			}
		}
		return {
			r: Math.max( 0, Math.min( 255, Math.round( parseFloat( m[1] ) ) ) ),
			g: Math.max( 0, Math.min( 255, Math.round( parseFloat( m[2] ) ) ) ),
			b: Math.max( 0, Math.min( 255, Math.round( parseFloat( m[3] ) ) ) ),
			a: Math.max( 0, Math.min( 1, isNaN( a ) ? 1 : a ) )
		};
	}

	function blendRgbaOver( fg, bg ) {
		var a = fg.a;
		if ( a >= 0.999 ) {
			return { r: fg.r, g: fg.g, b: fg.b, a: 1 };
		}
		if ( a <= 0.001 ) {
			return bg;
		}
		return {
			r: Math.round( fg.r * a + bg.r * ( 1 - a ) ),
			g: Math.round( fg.g * a + bg.g * ( 1 - a ) ),
			b: Math.round( fg.b * a + bg.b * ( 1 - a ) ),
			a: 1
		};
	}

	function relativeLuminance( rgb ) {
		var srgb = [ rgb.r / 255, rgb.g / 255, rgb.b / 255 ].map( function ( c ) {
			return c <= 0.03928 ? c / 12.92 : Math.pow( ( c + 0.055 ) / 1.055, 2.4 );
		} );
		return 0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2];
	}

	function wcagContrastRatio( rgb1, rgb2 ) {
		var l1 = relativeLuminance( rgb1 );
		var l2 = relativeLuminance( rgb2 );
		return ( Math.max( l1, l2 ) + 0.05 ) / ( Math.min( l1, l2 ) + 0.05 );
	}

	function rgbToHsl( r, g, b ) {
		r /= 255;
		g /= 255;
		b /= 255;
		var max = Math.max( r, g, b );
		var min = Math.min( r, g, b );
		var h = 0;
		var s = 0;
		var l = ( max + min ) / 2;
		if ( max !== min ) {
			var d = max - min;
			s = l > 0.5 ? d / ( 2 - max - min ) : d / ( max + min );
			switch ( max ) {
				case r: h = ( g - b ) / d + ( g < b ? 6 : 0 ); break;
				case g: h = ( b - r ) / d + 2; break;
				case b: h = ( r - g ) / d + 4; break;
			}
			h /= 6;
		}
		return { h: h, s: s, l: l };
	}

	function hslToRgb( h, s, l ) {
		function hue2rgb( p, q, t ) {
			if ( t < 0 ) t += 1;
			if ( t > 1 ) t -= 1;
			if ( t < 1 / 6 ) return p + ( q - p ) * 6 * t;
			if ( t < 1 / 2 ) return q;
			if ( t < 2 / 3 ) return p + ( q - p ) * ( 2 / 3 - t ) * 6;
			return p;
		}
		var r, g, b;
		if ( s === 0 ) {
			r = g = b = l;
		} else {
			var q = l < 0.5 ? l * ( 1 + s ) : l + s - l * s;
			var p = 2 * l - q;
			r = hue2rgb( p, q, h + 1 / 3 );
			g = hue2rgb( p, q, h );
			b = hue2rgb( p, q, h - 1 / 3 );
		}
		return {
			r: Math.round( r * 255 ),
			g: Math.round( g * 255 ),
			b: Math.round( b * 255 ),
			a: 1
		};
	}

	function adjustColorForDarkCanvas( fgRgb, bgRgb, targetContrast ) {
		var bgLum = relativeLuminance( bgRgb );
		var hsl = rgbToHsl( fgRgb.r, fgRgb.g, fgRgb.b );
		var isDarkBg = bgLum < 0.25;
		var lo, hi, best = null, i, mid, candidate;

		if ( isDarkBg ) {
			lo = Math.max( hsl.l, 0.25 );
			hi = 0.96;
			for ( i = 0; i < 12; i++ ) {
				mid = ( lo + hi ) / 2;
				candidate = hslToRgb( hsl.h, hsl.s, mid );
				if ( wcagContrastRatio( candidate, bgRgb ) >= targetContrast ) {
					best = candidate;
					hi = mid;
				} else {
					lo = mid;
				}
			}
			return best || hslToRgb( hsl.h, Math.min( hsl.s, 0.35 ), 0.9 );
		}

		lo = 0.04;
		hi = Math.min( hsl.l, 0.65 );
		for ( i = 0; i < 12; i++ ) {
			mid = ( lo + hi ) / 2;
			candidate = hslToRgb( hsl.h, hsl.s, mid );
			if ( wcagContrastRatio( candidate, bgRgb ) >= targetContrast ) {
				best = candidate;
				lo = mid;
			} else {
				hi = mid;
			}
		}
		return best || { r: 17, g: 24, b: 39, a: 1 };
	}

	function hasDirectNonWhitespaceText( el ) {
		var child = el.firstChild;
		while ( child ) {
			if ( child.nodeType === 3 && child.nodeValue && child.nodeValue.trim() !== '' ) {
				return true;
			}
			child = child.nextSibling;
		}
		return false;
	}

	function getEffectiveElementBg( el, body, win, defaultBg ) {
		var stack = [];
		var cur = el;
		while ( cur && cur.nodeType === 1 ) {
			stack.push( cur );
			if ( cur === body ) {
				break;
			}
			cur = cur.parentElement;
		}
		var bg = defaultBg;
		for ( var i = stack.length - 1; i >= 0; i-- ) {
			var cs = win.getComputedStyle( stack[ i ] );
			var parsed = parseCssColorStr( cs ? cs.backgroundColor : '' );
			if ( parsed && parsed.a > 0.01 ) {
				bg = blendRgbaOver( parsed, bg );
			}
		}
		return bg;
	}

	function clearDarkContrastAdjustments( editor ) {
		if ( ! editor ) return;
		var doc = null;
		var body = null;
		try {
			doc = editor.getDoc();
			body = editor.getBody();
		} catch ( e ) {}
		var styleId = 'mce-dark-contrast-styles-' + String( editor.id || 'editor' ).replace( /[^a-zA-Z0-9_-]/g, '' );
		if ( doc ) {
			var oldStyle = doc.getElementById( styleId );
			if ( oldStyle && oldStyle.parentNode ) {
				oldStyle.parentNode.removeChild( oldStyle );
			}
		}
		if ( body && body.querySelectorAll ) {
			Array.prototype.forEach.call( body.querySelectorAll( '[data-mce-dc]' ), function ( el ) {
				el.removeAttribute( 'data-mce-dc' );
			} );
		}
	}

	function applyDarkContrastAdjustments( editor ) {
		if ( ! editor || typeof editor.getDoc !== 'function' || typeof editor.getBody !== 'function' ) {
			return;
		}
		if ( resolveTheme().skin !== 'oxide-dark' ) {
			clearDarkContrastAdjustments( editor );
			return;
		}

		var doc = null;
		var body = null;
		try {
			doc = editor.getDoc();
			body = editor.getBody();
		} catch ( errDoc ) {}
		if ( ! doc || ! doc.head || ! body ) {
			return;
		}

		var win = doc.defaultView || window;
		var styleId = 'mce-dark-contrast-styles-' + String( editor.id || 'editor' ).replace( /[^a-zA-Z0-9_-]/g, '' );
		var styleEl = doc.getElementById( styleId );

		if ( styleEl ) {
			styleEl.disabled = true;
		}

		var defaultDarkBg = { r: 34, g: 47, b: 62, a: 1 };
		var bodyCs = win.getComputedStyle( body );
		var parsedBodyBg = parseCssColorStr( bodyCs ? bodyCs.backgroundColor : '' );
		var canvasBg = ( parsedBodyBg && parsedBodyBg.a > 0.05 )
			? blendRgbaOver( parsedBodyBg, { r: 255, g: 255, b: 255, a: 1 } )
			: defaultDarkBg;

		// Non interviene se l'area di scrittura ha uno sfondo chiaro (es. blocco inline Gutenberg su tema chiaro)
		if ( relativeLuminance( canvasBg ) >= 0.25 ) {
			if ( styleEl ) {
				styleEl.disabled = false;
			}
			clearDarkContrastAdjustments( editor );
			return;
		}

		var colorTokenMap = {};
		var tokenCounter = 0;
		var scopeToken = String( editor.id || 'ed' ).replace( /[^a-zA-Z0-9_-]/g, '' );
		var assignments = [];
		var skippedSelector = 'script, style, iframe, svg, img, br, hr, [data-mce-bogus], [data-wp-embed-preview], .mce-preview-object, .mce-item-anchor';

		var allEls = body.querySelectorAll( '*' );
		Array.prototype.forEach.call( allEls, function ( el ) {
			var tag = el.tagName ? el.tagName.toLowerCase() : '';
			if ( tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'svg' || tag === 'img' || tag === 'br' || tag === 'hr' ) {
				return;
			}
			if ( el.closest && el.closest( skippedSelector ) ) {
				if ( el.hasAttribute( 'data-mce-dc' ) ) {
					el.removeAttribute( 'data-mce-dc' );
				}
				return;
			}

			var hasExplicitColorAttr = el.hasAttribute( 'color' ) ||
				( el.style && ( el.style.color || el.style.backgroundColor || el.style.background ) );
			if ( ! hasExplicitColorAttr && ! hasDirectNonWhitespaceText( el ) ) {
				if ( el.hasAttribute( 'data-mce-dc' ) ) {
					el.removeAttribute( 'data-mce-dc' );
				}
				return;
			}

			var cs = win.getComputedStyle( el );
			var fg = parseCssColorStr( cs ? cs.color : '' );
			if ( ! fg || fg.a < 0.05 ) {
				if ( el.hasAttribute( 'data-mce-dc' ) ) {
					el.removeAttribute( 'data-mce-dc' );
				}
				return;
			}

			var effBg = getEffectiveElementBg( el, body, win, canvasBg );
			var effFg = fg.a < 0.99 ? blendRgbaOver( fg, effBg ) : fg;
			var ratio = wcagContrastRatio( effFg, effBg );

			if ( ratio < 4.5 ) {
				var adj = adjustColorForDarkCanvas( effFg, effBg, 4.8 );
				var cssColor = 'rgb(' + adj.r + ', ' + adj.g + ', ' + adj.b + ')';
				var token = colorTokenMap[ cssColor ];
				if ( ! token ) {
					token = scopeToken + '_' + ( tokenCounter++ );
					colorTokenMap[ cssColor ] = token;
				}
				if ( el.getAttribute( 'data-mce-dc' ) !== token ) {
					el.setAttribute( 'data-mce-dc', token );
				}
				assignments.push( token );
			} else if ( el.hasAttribute( 'data-mce-dc' ) ) {
				el.removeAttribute( 'data-mce-dc' );
			}
		} );

		var rules = [];
		Object.keys( colorTokenMap ).forEach( function ( cssColor ) {
			var tok = colorTokenMap[ cssColor ];
			rules.push( '[data-mce-dc="' + tok + '"] { color: ' + cssColor + ' !important; }' );
		} );
		var cssText = rules.join( '\n' );

		if ( ! cssText ) {
			if ( styleEl && styleEl.parentNode ) {
				styleEl.parentNode.removeChild( styleEl );
			}
			return;
		}

		if ( ! styleEl ) {
			styleEl = doc.createElement( 'style' );
			styleEl.id = styleId;
			styleEl.type = 'text/css';
			doc.head.appendChild( styleEl );
		}
		if ( styleEl.textContent !== cssText ) {
			styleEl.textContent = cssText;
		}
		styleEl.disabled = false;
	}

	function isYoutubePlaylistUrlStr( src ) {
		if ( ! src || typeof src !== 'string' ) {
			return false;
		}
		return /youtube(?:-nocookie)?\.com\/embed(?:\/videoseries\b|[\/?][^"'\s]*(?:[?&](?:amp;|#038;)?(?:list=[a-zA-Z0-9_-]+|listType=playlist|playlist=[a-zA-Z0-9_-]+)))/i.test( src ) ||
			/(?:youtube(?:-nocookie)?\.com|youtu\.be)\/[^"'\s]*(?:[?&]list=[a-zA-Z0-9_-]+|\/playlist\?)/i.test( src );
	}

	function createEditorPlaylistBadgeNode( doc ) {
		var isIt = settings.isItalian !== undefined ? !! settings.isItalian : ( ( document.documentElement.lang || navigator.language || '' ).toLowerCase().indexOf( 'it' ) === 0 );
		var el = doc.createElement( 'span' );
		el.className = 'mce-yt-editor-playlist-badge';
		el.setAttribute( 'data-mce-bogus', 'all' );
		el.setAttribute( 'contenteditable', 'false' );
		el.style.cssText = 'display:inline-flex;align-items:center;gap:6px;margin:0 0 6px 0;padding:4px 10px;border-radius:6px;border:1px solid rgba(30,64,175,0.45);border-left:3px solid #1d4ed8;background:#0f172a;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;font-size:12px;line-height:1.35;font-weight:600;user-select:none;';
		el.innerHTML =
			'<span class="wp-embed-playlist-badge__icon" aria-hidden="true" style="color:#60a5fa;font-size:13px;">☰</span>' +
			'<span class="wp-embed-playlist-badge__title">' + ( isIt ? 'Playlist YouTube' : 'YouTube Playlist' ) + '</span>' +
			'<span class="wp-embed-playlist-badge__sep" aria-hidden="true" style="opacity:0.5;">·</span>' +
			'<span class="wp-embed-playlist-badge__sub" style="font-weight:400;color:#93c5fd;">' + ( isIt ? 'Contiene più video' : 'Multiple videos' ) + '</span>';
		return el;
	}

	function tagPlaylistEmbedsInEditor( editor ) {
		if ( ! editor || typeof editor.getBody !== 'function' ) {
			return;
		}
		var doc = null;
		var body = null;
		try {
			doc = editor.getDoc();
			body = editor.getBody();
		} catch ( e ) {}
		if ( ! doc || ! body || ! body.querySelectorAll ) {
			return;
		}

		// 1. Oggetti preview TinyMCE media (.mce-preview-object)
		var objs = body.querySelectorAll( '.mce-preview-object' );
		Array.prototype.forEach.call( objs, function ( obj ) {
			var src = obj.getAttribute( 'data-mce-p-src' ) || '';
			if ( ! src ) {
				var innerFrame = obj.querySelector( 'iframe[src]' );
				if ( innerFrame ) {
					src = innerFrame.getAttribute( 'src' ) || '';
				}
			}
			var existingBadge = obj.querySelector( ':scope > .mce-yt-editor-playlist-badge' );
			if ( isYoutubePlaylistUrlStr( src ) ) {
				if ( obj.getAttribute( 'data-mce-yt-playlist' ) !== '1' ) {
					obj.setAttribute( 'data-mce-yt-playlist', '1' );
				}
				if ( ! existingBadge ) {
					obj.insertBefore( createEditorPlaylistBadgeNode( doc ), obj.firstChild );
				}
			} else {
				if ( obj.hasAttribute( 'data-mce-yt-playlist' ) ) {
					obj.removeAttribute( 'data-mce-yt-playlist' );
				}
				if ( existingBadge && existingBadge.parentNode ) {
					existingBadge.parentNode.removeChild( existingBadge );
				}
			}
		} );

		// 2. Iframe YouTube diretti fuori da .mce-preview-object e .wp-embed-preview-block
		var frames = body.querySelectorAll( 'iframe[src]' );
		Array.prototype.forEach.call( frames, function ( frame ) {
			if ( frame.closest && frame.closest( '.mce-preview-object, .wp-embed-preview-block' ) ) {
				return;
			}
			var src = frame.getAttribute( 'src' ) || '';
			var prev = frame.previousElementSibling;
			var hasBadge = prev && prev.classList && prev.classList.contains( 'mce-yt-editor-playlist-badge' );
			if ( isYoutubePlaylistUrlStr( src ) ) {
				if ( frame.getAttribute( 'data-mce-yt-playlist' ) !== '1' ) {
					frame.setAttribute( 'data-mce-yt-playlist', '1' );
				}
				if ( ! hasBadge && frame.parentNode ) {
					var badgeNode = createEditorPlaylistBadgeNode( doc );
					badgeNode.style.display = 'inline-flex';
					frame.parentNode.insertBefore( badgeNode, frame );
				}
			} else {
				if ( frame.hasAttribute( 'data-mce-yt-playlist' ) ) {
					frame.removeAttribute( 'data-mce-yt-playlist' );
				}
				if ( hasBadge && prev.parentNode ) {
					prev.parentNode.removeChild( prev );
				}
			}
		} );
	}

	function isValidAnchorId( id, el ) {
		if ( ! id || typeof id !== 'string' ) {
			return false;
		}
		var trimmed = id.trim();
		if ( ! trimmed ) {
			return false;
		}
		// Escludi ID generati automaticamente da TinyMCE / WP / browser
		if ( trimmed === 'tinymce' || trimmed === 'mce-content-body' ) {
			return false;
		}
		if ( /^mce[-_]/i.test( trimmed ) || /^wp[-_]/i.test( trimmed ) || /^editor[-_]/i.test( trimmed ) || /^block[-_]/i.test( trimmed ) ) {
			return false;
		}
		if ( el ) {
			if ( el.getAttribute && ( el.getAttribute( 'data-mce-bogus' ) || ( el.closest && el.closest( '[data-mce-bogus]' ) ) ) ) {
				return false;
			}
			if ( el.hasAttribute && ( el.hasAttribute( 'data-block' ) || el.hasAttribute( 'data-type' ) ) ) {
				return false;
			}
			var tagName = el.tagName ? el.tagName.toLowerCase() : '';
			if ( tagName === 'body' || tagName === 'html' || tagName === 'script' || tagName === 'style' || tagName === 'link' || tagName === 'iframe' ) {
				return false;
			}
		}
		return true;
	}

	function normalizeAnchorIdValue( raw ) {
		if ( typeof raw !== 'string' ) {
			return '';
		}
		var cleaned = raw.trim().replace( /^#+/, '' ).trim();
		cleaned = cleaned.replace( /\s+/g, '-' );
		return cleaned;
	}

	function notifyAnchorEditorChanged( editor ) {
		if ( ! editor ) {
			return;
		}
		try {
			if ( typeof editor.nodeChanged === 'function' ) {
				editor.nodeChanged();
			}
			if ( typeof editor.setDirty === 'function' ) {
				editor.setDirty( true );
			}
			if ( typeof editor.dispatch === 'function' ) {
				editor.dispatch( 'change' );
			} else if ( typeof editor.fire === 'function' ) {
				editor.fire( 'change' );
			}
		} catch ( err ) {}
		syncTargetElement( editor );
	}

	function getAnchorContextText( el ) {
		if ( ! el ) {
			return '';
		}
		var cleanStr = function ( s ) {
			return ( s || '' ).replace( /\u00a0/g, ' ' ).replace( /\s+/g, ' ' ).trim();
		};
		var ownText = cleanStr( el.textContent );
		if ( ownText ) {
			return ownText.length > 80 ? ownText.slice( 0, 77 ) + '...' : ownText;
		}
		// Ancora vuota: cerca il testo del blocco genitore o dei fratelli vicini
		var sibling = el.nextSibling;
		while ( sibling ) {
			var sibText = cleanStr( sibling.textContent );
			if ( sibText ) {
				return '→ ' + ( sibText.length > 75 ? sibText.slice( 0, 72 ) + '...' : sibText );
			}
			sibling = sibling.nextSibling;
		}
		var parent = el.parentElement;
		if ( parent ) {
			var parentText = cleanStr( parent.textContent );
			if ( parentText ) {
				return '→ ' + ( parentText.length > 75 ? parentText.slice( 0, 72 ) + '...' : parentText );
			}
			var nextEl = parent.nextElementSibling;
			if ( nextEl ) {
				var nextBlockText = cleanStr( nextEl.textContent );
				if ( nextBlockText ) {
					return '→ ' + ( nextBlockText.length > 75 ? nextBlockText.slice( 0, 72 ) + '...' : nextBlockText );
				}
			}
		}
		return '';
	}

	function collectDocumentAnchors( editor ) {
		var root = editor && typeof editor.getBody === 'function' ? editor.getBody() : null;
		var anchors = [];
		var linkCountById = {};
		var idOccurrences = {};

		if ( ! root || typeof root.querySelectorAll !== 'function' ) {
			return { anchors: anchors, linkCountById: linkCountById };
		}

		// Conta tutti i link interni #id nel documento
		var internalLinks = root.querySelectorAll( 'a[href^="#"]' );
		Array.prototype.forEach.call( internalLinks, function ( linkEl ) {
			var href = ( linkEl.getAttribute( 'href' ) || '' ).trim();
			if ( href.length > 1 ) {
				var targetId = href.substring( 1 );
				linkCountById[ targetId ] = ( linkCountById[ targetId ] || 0 ) + 1;
			}
		} );

		var candidates = root.querySelectorAll( '[id], a[name], .mce-item-anchor' );
		Array.prototype.forEach.call( candidates, function ( el ) {
			var rawId = el.getAttribute( 'id' );
			var rawName = el.getAttribute( 'name' );
			var id = ( rawId || rawName || '' ).trim();
			if ( ! isValidAnchorId( id, el ) ) {
				return;
			}

			var tagName = el.tagName ? el.tagName.toLowerCase() : '';
			var hrefAttr = el.getAttribute( 'href' );
			var hasHref = tagName === 'a' && hrefAttr !== null && hrefAttr !== '';
			var ownText = ( el.textContent || '' ).replace( /\u00a0/g, ' ' ).trim();
			var isEmptyAnchor = ( tagName === 'a' || tagName === 'span' ) && ownText === '';

			idOccurrences[ id ] = ( idOccurrences[ id ] || 0 ) + 1;

			anchors.push( {
				el: el,
				id: id,
				hasIdAttr: !! rawId,
				hasNameAttr: !! rawName,
				tagName: tagName,
				hasHref: hasHref,
				href: hrefAttr || '',
				isEmptyAnchor: isEmptyAnchor,
				previewText: getAnchorContextText( el ),
				incomingLinksCount: linkCountById[ id ] || 0,
				isDuplicate: false
			} );
		} );

		anchors.forEach( function ( item ) {
			if ( idOccurrences[ item.id ] > 1 ) {
				item.isDuplicate = true;
			}
		} );

		return { anchors: anchors, linkCountById: linkCountById };
	}

	function previewAnchorInEditor( editor, el ) {
		if ( ! editor || ! el ) {
			return false;
		}
		var root = typeof editor.getBody === 'function' ? editor.getBody() : null;
		if ( root ) {
			var prevFlashes = root.querySelectorAll( '.mce-anchor-flash' );
			Array.prototype.forEach.call( prevFlashes, function ( node ) {
				node.classList.remove( 'mce-anchor-flash' );
			} );
		}

		// Assicura visibilità anche del contenitore/iframe dell'editor senza rubare il focus al modal aperto
		try {
			if ( ! editor.inline && typeof editor.getContainer === 'function' ) {
				var container = editor.getContainer();
				if ( container && typeof container.getBoundingClientRect === 'function' ) {
					var rect = container.getBoundingClientRect();
					if ( rect.top < 0 || rect.bottom > window.innerHeight ) {
						container.scrollIntoView( { behavior: 'smooth', block: 'nearest' } );
					}
				}
			} else if ( typeof editor.getDoc === 'function' ) {
				var edDoc = editor.getDoc();
				var frameEl = edDoc && edDoc.defaultView ? edDoc.defaultView.frameElement : null;
				if ( frameEl && typeof frameEl.getBoundingClientRect === 'function' ) {
					var fRect = frameEl.getBoundingClientRect();
					if ( fRect.top < 0 || fRect.bottom > window.innerHeight ) {
						frameEl.scrollIntoView( { behavior: 'smooth', block: 'nearest' } );
					}
				}
			}
		} catch ( errContainer ) {}

		try {
			if ( typeof el.scrollIntoView === 'function' ) {
				el.scrollIntoView( { behavior: 'smooth', block: 'center', inline: 'nearest' } );
			}
		} catch ( errScroll ) {
			try {
				el.scrollIntoView( true );
			} catch ( errScroll2 ) {}
		}

		if ( el.classList ) {
			el.classList.add( 'mce-anchor-flash' );
			window.setTimeout( function () {
				if ( el && el.classList ) {
					el.classList.remove( 'mce-anchor-flash' );
					if ( el.getAttribute( 'class' ) === '' ) {
						el.removeAttribute( 'class' );
					}
				}
			}, 2800 );
		}
		return true;
	}

	function jumpToAnchorElement( editor, el ) {
		if ( ! editor || ! el ) {
			return false;
		}
		var isIt = settings.isItalian !== undefined ? !! settings.isItalian : ( ( document.documentElement.lang || navigator.language || '' ).toLowerCase().indexOf( 'it' ) === 0 );
		var root = typeof editor.getBody === 'function' ? editor.getBody() : null;
		if ( root ) {
			var prevFlashes = root.querySelectorAll( '.mce-anchor-flash' );
			Array.prototype.forEach.call( prevFlashes, function ( node ) {
				node.classList.remove( 'mce-anchor-flash' );
			} );
		}

		try {
			if ( typeof editor.focus === 'function' ) {
				editor.focus();
			}
		} catch ( errFocus ) {}

		// Se in modalità iframe (TinyMCE classico o Gutenberg editor-canvas), assicura che anche il contenitore/iframe sia visibile
		try {
			if ( ! editor.inline && typeof editor.getContainer === 'function' ) {
				var container = editor.getContainer();
				if ( container && typeof container.getBoundingClientRect === 'function' ) {
					var rect = container.getBoundingClientRect();
					if ( rect.top < 0 || rect.bottom > window.innerHeight ) {
						container.scrollIntoView( { behavior: 'smooth', block: 'nearest' } );
					}
				}
			} else if ( typeof editor.getDoc === 'function' ) {
				var edDoc = editor.getDoc();
				var frameEl = edDoc && edDoc.defaultView ? edDoc.defaultView.frameElement : null;
				if ( frameEl && typeof frameEl.getBoundingClientRect === 'function' ) {
					var fRect = frameEl.getBoundingClientRect();
					if ( fRect.top < 0 || fRect.bottom > window.innerHeight ) {
						frameEl.scrollIntoView( { behavior: 'smooth', block: 'nearest' } );
					}
				}
			}
		} catch ( errContainer ) {}

		try {
			if ( typeof el.scrollIntoView === 'function' ) {
				el.scrollIntoView( { behavior: 'smooth', block: 'center', inline: 'nearest' } );
			}
		} catch ( errScroll ) {
			try {
				el.scrollIntoView( true );
			} catch ( errScroll2 ) {}
		}

		try {
			if ( editor.selection ) {
				var isEmptyEl = ! ( ( el.textContent || '' ).replace( /\u00a0/g, ' ' ).trim() );
				if ( isEmptyEl || el.tagName === 'A' || el.tagName === 'SPAN' ) {
					editor.selection.select( el );
				} else if ( typeof editor.selection.setCursorLocation === 'function' ) {
					editor.selection.setCursorLocation( el, 0 );
				}
				editor.nodeChanged();
			}
		} catch ( errSel ) {}

		if ( el.classList ) {
			el.classList.add( 'mce-anchor-flash' );
			window.setTimeout( function () {
				if ( el && el.classList ) {
					el.classList.remove( 'mce-anchor-flash' );
					if ( el.getAttribute( 'class' ) === '' ) {
						el.removeAttribute( 'class' );
					}
				}
			}, 2800 );
		}

		var anchorId = el.getAttribute( 'id' ) || el.getAttribute( 'name' ) || '';
		if ( editor.notificationManager && anchorId ) {
			editor.notificationManager.open( {
				text: isIt ? 'Ancora #' + anchorId + ' evidenziata nell\'editor' : 'Anchor #' + anchorId + ' highlighted in editor',
				type: 'info',
				timeout: 2200
			} );
		}
		return true;
	}

	function openAnchorManager( editor, options ) {
		if ( ! editor ) {
			return;
		}
		options = options || {};
		var isIt = settings.isItalian !== undefined ? !! settings.isItalian : ( ( document.documentElement.lang || navigator.language || '' ).toLowerCase().indexOf( 'it' ) === 0 );
		var isDark = resolveTheme().skin === 'oxide-dark';

		// Rimuove eventuali istanze già aperte
		var existingOverlay = document.getElementById( 'mce-anchor-manager-overlay' );
		if ( existingOverlay && existingOverlay.parentNode ) {
			existingOverlay.parentNode.removeChild( existingOverlay );
		}

		// Salva selezione e nodo corrente prima che il modal prenda il focus
		var savedBookmark = null;
		try {
			if ( editor.selection && typeof editor.selection.getBookmark === 'function' ) {
				savedBookmark = editor.selection.getBookmark( 2, true );
			}
		} catch ( errBm ) {}

		var currentNode = editor.selection ? editor.selection.getNode() : null;
		var selectedText = '';
		try {
			selectedText = editor.selection ? ( editor.selection.getContent( { format: 'text' } ) || '' ).trim() : '';
		} catch ( errSelText ) {}

		var linkParent = ( currentNode && editor.dom ) ? editor.dom.getParent( currentNode, 'a[href]' ) : null;
		var anchorParent = ( currentNode && editor.dom ) ? editor.dom.getParent( currentNode, 'a[id]:not([href]), a[name]:not([href]), .mce-item-anchor' ) : null;
		var blockParent = ( currentNode && editor.dom ) ? editor.dom.getParent( currentNode, 'h1,h2,h3,h4,h5,h6,p,blockquote,div,li,section,article' ) : null;

		var editingLinkNode = null;
		var initialHref = '';
		var initialLinkText = selectedText;
		if ( linkParent ) {
			var rawHref = ( linkParent.getAttribute( 'href' ) || '' ).trim();
			if ( rawHref.indexOf( '#' ) === 0 || editor.dom.hasClass( linkParent, 'mce-item-anchor' ) ) {
				editingLinkNode = linkParent;
				initialHref = rawHref;
				initialLinkText = ( linkParent.innerText || linkParent.textContent || '' ).trim();
			}
		}

		var focusedAnchorId = '';
		if ( anchorParent ) {
			focusedAnchorId = ( anchorParent.getAttribute( 'id' ) || anchorParent.getAttribute( 'name' ) || '' ).trim();
		} else if ( blockParent && isValidAnchorId( blockParent.getAttribute( 'id' ), blockParent ) ) {
			focusedAnchorId = blockParent.getAttribute( 'id' ).trim();
		}

		var activeTab = options.tab || ( editingLinkNode ? 'link' : 'list' );
		var searchQuery = '';
		var editingRowEl = options.editTarget || null;
		var confirmDeleteEl = null;

		var overlay = document.createElement( 'div' );
		overlay.id = 'mce-anchor-manager-overlay';
		overlay.className = 'mce-anchor-overlay';
		overlay.setAttribute( 'role', 'dialog' );
		overlay.setAttribute( 'aria-modal', 'true' );
		overlay.setAttribute( 'aria-label', isIt ? 'Gestione Ancore' : 'Anchor Manager' );

		var modal = document.createElement( 'div' );
		modal.className = 'mce-anchor-modal' + ( isDark ? ' mce-anchor-modal--dark' : '' );
		overlay.appendChild( modal );

		// Header
		var header = document.createElement( 'div' );
		header.className = 'mce-anchor-modal__header';
		var titleEl = document.createElement( 'h2' );
		titleEl.className = 'mce-anchor-modal__title';
		titleEl.textContent = isIt ? '⚓ Gestione Ancore e Link (#)' : '⚓ Anchor & Link (#) Manager';
		var closeBtn = document.createElement( 'button' );
		closeBtn.type = 'button';
		closeBtn.className = 'mce-anchor-modal__close';
		closeBtn.setAttribute( 'aria-label', isIt ? 'Chiudi' : 'Close' );
		closeBtn.textContent = '×';
		header.appendChild( titleEl );
		header.appendChild( closeBtn );
		modal.appendChild( header );

		// Tabs
		var tabsBar = document.createElement( 'div' );
		tabsBar.className = 'mce-anchor-modal__tabs';

		var tabListBtn = document.createElement( 'button' );
		tabListBtn.type = 'button';
		tabListBtn.className = 'mce-anchor-tab';
		var tabListLabel = document.createElement( 'span' );
		tabListLabel.textContent = isIt ? 'Trova & Modifica' : 'Find & Edit';
		var tabListCount = document.createElement( 'span' );
		tabListCount.className = 'mce-anchor-tab__count';
		tabListBtn.appendChild( tabListLabel );
		tabListBtn.appendChild( tabListCount );

		var tabLinkBtn = document.createElement( 'button' );
		tabLinkBtn.type = 'button';
		tabLinkBtn.className = 'mce-anchor-tab';
		tabLinkBtn.textContent = editingLinkNode ?
			( isIt ? 'Modifica Link (#)' : 'Edit Link (#)' ) :
			( isIt ? 'Inserisci Link (#)' : 'Insert Link (#)' );

		var tabCreateBtn = document.createElement( 'button' );
		tabCreateBtn.type = 'button';
		tabCreateBtn.className = 'mce-anchor-tab';
		tabCreateBtn.textContent = isIt ? 'Nuova Ancora' : 'New Anchor';

		tabsBar.appendChild( tabListBtn );
		tabsBar.appendChild( tabLinkBtn );
		tabsBar.appendChild( tabCreateBtn );
		modal.appendChild( tabsBar );

		// Body
		var bodyEl = document.createElement( 'div' );
		bodyEl.className = 'mce-anchor-modal__body';
		modal.appendChild( bodyEl );

		function restoreBookmark() {
			try {
				if ( typeof editor.focus === 'function' ) {
					editor.focus();
				}
				if ( savedBookmark && editor.selection && typeof editor.selection.moveToBookmark === 'function' ) {
					editor.selection.moveToBookmark( savedBookmark );
				}
			} catch ( errRestore ) {}
		}

		function closeModal( shouldRestoreFocus ) {
			document.removeEventListener( 'keydown', onKeyDown, true );
			if ( overlay.parentNode ) {
				overlay.parentNode.removeChild( overlay );
			}
			if ( shouldRestoreFocus ) {
				try {
					if ( typeof editor.focus === 'function' ) {
						editor.focus();
					}
				} catch ( e ) {}
			}
		}

		function onKeyDown( e ) {
			if ( e.key === 'Escape' ) {
				e.preventDefault();
				e.stopPropagation();
				closeModal( true );
			}
		}

		closeBtn.addEventListener( 'click', function () {
			closeModal( true );
		} );
		overlay.addEventListener( 'click', function ( e ) {
			if ( e.target === overlay ) {
				closeModal( true );
			}
		} );
		document.addEventListener( 'keydown', onKeyDown, true );

		function updateTabButtons( totalCount ) {
			tabListCount.textContent = String( totalCount );
			tabListBtn.classList.toggle( 'is-active', activeTab === 'list' );
			tabLinkBtn.classList.toggle( 'is-active', activeTab === 'link' );
			tabCreateBtn.classList.toggle( 'is-active', activeTab === 'create' );
		}

		function renderListTab() {
			var state = collectDocumentAnchors( editor );
			updateTabButtons( state.anchors.length );
			bodyEl.innerHTML = '';

			var searchBar = document.createElement( 'div' );
			searchBar.className = 'mce-anchor-search-bar';

			var searchWrap = document.createElement( 'div' );
			searchWrap.className = 'mce-anchor-search-wrap';
			var searchInput = document.createElement( 'input' );
			searchInput.type = 'text';
			searchInput.className = 'mce-anchor-input';
			searchInput.value = searchQuery;
			searchInput.placeholder = isIt ? '🔍 Cerca per #id, tag o testo nel documento...' : '🔍 Search by #id, tag or document text...';
			var clearSearchBtn = document.createElement( 'button' );
			clearSearchBtn.type = 'button';
			clearSearchBtn.className = 'mce-anchor-search-clear';
			clearSearchBtn.title = isIt ? 'Pulisci ricerca' : 'Clear search';
			clearSearchBtn.textContent = '×';
			clearSearchBtn.style.display = searchQuery ? 'block' : 'none';
			searchWrap.appendChild( searchInput );
			searchWrap.appendChild( clearSearchBtn );

			var badgeToggleLabel = document.createElement( 'label' );
			badgeToggleLabel.className = 'mce-anchor-toggle-label';
			var badgeToggleCheckbox = document.createElement( 'input' );
			badgeToggleCheckbox.type = 'checkbox';
			badgeToggleCheckbox.checked = getShowAnchorBadgesPref();
			var badgeToggleText = document.createElement( 'span' );
			badgeToggleText.textContent = isIt ? 'Mostra badge nell\'editor' : 'Show badges in editor';
			badgeToggleLabel.appendChild( badgeToggleCheckbox );
			badgeToggleLabel.appendChild( badgeToggleText );

			searchBar.appendChild( searchWrap );
			searchBar.appendChild( badgeToggleLabel );
			bodyEl.appendChild( searchBar );

			var listEl = document.createElement( 'div' );
			listEl.className = 'mce-anchor-list';
			bodyEl.appendChild( listEl );

			badgeToggleCheckbox.addEventListener( 'change', function () {
				setShowAnchorBadgesPref( badgeToggleCheckbox.checked );
				applyAnchorBadgesVisibility( editor );
			} );

			function renderItems() {
				var latestState = collectDocumentAnchors( editor );
				updateTabButtons( latestState.anchors.length );
				listEl.innerHTML = '';

				var q = searchQuery.trim().toLowerCase().replace( /^#+/, '' );
				var filtered = latestState.anchors.filter( function ( item ) {
					if ( ! q ) {
						return true;
					}
					return (
						item.id.toLowerCase().indexOf( q ) !== -1 ||
						item.tagName.toLowerCase().indexOf( q ) !== -1 ||
						( item.previewText && item.previewText.toLowerCase().indexOf( q ) !== -1 )
					);
				} );

				if ( latestState.anchors.length === 0 ) {
					var emptyAll = document.createElement( 'div' );
					emptyAll.className = 'mce-anchor-empty';
					emptyAll.textContent = isIt ?
						'Nessuna ancora trovata in questo documento. Usa la scheda "Nuova Ancora" per inserirne una.' :
						'No anchors found in this document. Use the "New Anchor" tab to insert one.';
					listEl.appendChild( emptyAll );
					return;
				}

				if ( filtered.length === 0 ) {
					var emptySearch = document.createElement( 'div' );
					emptySearch.className = 'mce-anchor-empty';
					emptySearch.textContent = isIt ?
						'Nessuna ancora corrisponde alla ricerca "' + searchQuery + '".' :
						'No anchors match "' + searchQuery + '".';
					listEl.appendChild( emptySearch );
					return;
				}

				filtered.forEach( function ( item ) {
					var card = document.createElement( 'div' );
					card.className = 'mce-anchor-item';

					var topRow = document.createElement( 'div' );
					topRow.className = 'mce-anchor-item__top';

					var infoCol = document.createElement( 'div' );
					infoCol.className = 'mce-anchor-item__info';

					var badgesRow = document.createElement( 'div' );
					badgesRow.className = 'mce-anchor-item__badges';

					var pill = document.createElement( 'span' );
					pill.className = 'mce-anchor-pill';
					pill.textContent = '⚓ #' + item.id;
					badgesRow.appendChild( pill );

					var tagChip = document.createElement( 'span' );
					tagChip.className = 'mce-anchor-tag';
					tagChip.textContent = item.tagName;
					badgesRow.appendChild( tagChip );

					var metaSpan = document.createElement( 'span' );
					metaSpan.className = 'mce-anchor-meta';
					metaSpan.textContent = item.incomingLinksCount === 1 ?
						( isIt ? '1 link collegato' : '1 incoming link' ) :
						( isIt ? item.incomingLinksCount + ' link collegati' : item.incomingLinksCount + ' incoming links' );
					badgesRow.appendChild( metaSpan );

					if ( item.isDuplicate ) {
						var dupWarn = document.createElement( 'span' );
						dupWarn.className = 'mce-anchor-warn';
						dupWarn.textContent = isIt ? 'ID duplicato' : 'Duplicate ID';
						badgesRow.appendChild( dupWarn );
					}

					if ( item.hasHref ) {
						var legacyWarn = document.createElement( 'span' );
						legacyWarn.className = 'mce-anchor-warn';
						legacyWarn.textContent = isIt ? 'Ha anche href' : 'Also has href';
						badgesRow.appendChild( legacyWarn );
					}

					infoCol.appendChild( badgesRow );

					var previewEl = document.createElement( 'div' );
					previewEl.className = 'mce-anchor-item__preview';
					previewEl.textContent = item.previewText || ( isIt ? '(Ancora senza testo vicino)' : '(Anchor with no nearby text)' );
					previewEl.title = previewEl.textContent;
					infoCol.appendChild( previewEl );

					var actionsCol = document.createElement( 'div' );
					actionsCol.className = 'mce-anchor-item__actions';

					// Pulsante VAI
					var goBtn = document.createElement( 'button' );
					goBtn.type = 'button';
					goBtn.className = 'mce-anchor-btn mce-anchor-btn--go';
					goBtn.textContent = isIt ? 'Vai' : 'Go to';
					goBtn.title = isIt ? 'Scorri fino a questa ancora nell\'editor e selezionala' : 'Scroll to this anchor in the editor';
					goBtn.addEventListener( 'click', function () {
						closeModal( false );
						jumpToAnchorElement( editor, item.el );
					} );
					actionsCol.appendChild( goBtn );

					// Pulsante MODIFICA
					var editBtn = document.createElement( 'button' );
					editBtn.type = 'button';
					editBtn.className = 'mce-anchor-btn';
					editBtn.textContent = isIt ? 'Modifica' : 'Edit';
					editBtn.title = isIt ? 'Rinomina ID ancora ed aggiorna eventuali link' : 'Rename anchor ID and update links';
					editBtn.addEventListener( 'click', function () {
						confirmDeleteEl = null;
						editingRowEl = ( editingRowEl === item.el ) ? null : item.el;
						renderItems();
					} );
					actionsCol.appendChild( editBtn );

					// Pulsante COLLEGA
					var linkBtn = document.createElement( 'button' );
					linkBtn.type = 'button';
					linkBtn.className = 'mce-anchor-btn';
					linkBtn.textContent = isIt ? 'Collega' : 'Link';
					linkBtn.title = isIt ? 'Inserisci un link che punta a #' + item.id : 'Insert a link pointing to #' + item.id;
					linkBtn.addEventListener( 'click', function () {
						initialHref = '#' + item.id;
						if ( ! initialLinkText && ! editingLinkNode && item.previewText && item.previewText.indexOf( '→ ' ) !== 0 ) {
							initialLinkText = item.previewText;
						}
						activeTab = 'link';
						renderActiveTab();
					} );
					actionsCol.appendChild( linkBtn );

					// Pulsante ELIMINA
					if ( confirmDeleteEl === item.el ) {
						var confirmDelBtn = document.createElement( 'button' );
						confirmDelBtn.type = 'button';
						confirmDelBtn.className = 'mce-anchor-btn mce-anchor-btn--danger';
						confirmDelBtn.textContent = isIt ? 'Conferma' : 'Confirm';
						confirmDelBtn.addEventListener( 'click', function () {
							editor.undoManager.transact( function () {
								if ( item.isEmptyAnchor && ! item.hasHref ) {
									editor.dom.remove( item.el, false );
								} else if ( item.tagName === 'a' && ! item.hasHref ) {
									editor.dom.remove( item.el, true );
								} else {
									item.el.removeAttribute( 'id' );
									item.el.removeAttribute( 'name' );
									editor.dom.removeClass( item.el, 'mce-item-anchor' );
									if ( item.el.getAttribute( 'class' ) === '' ) {
										item.el.removeAttribute( 'class' );
									}
								}
							} );
							confirmDeleteEl = null;
							editingRowEl = null;
							notifyAnchorEditorChanged( editor );
							renderItems();
						} );
						var cancelDelBtn = document.createElement( 'button' );
						cancelDelBtn.type = 'button';
						cancelDelBtn.className = 'mce-anchor-btn';
						cancelDelBtn.textContent = isIt ? 'Annulla' : 'Cancel';
						cancelDelBtn.addEventListener( 'click', function () {
							confirmDeleteEl = null;
							renderItems();
						} );
						actionsCol.appendChild( confirmDelBtn );
						actionsCol.appendChild( cancelDelBtn );
					} else {
						var delBtn = document.createElement( 'button' );
						delBtn.type = 'button';
						delBtn.className = 'mce-anchor-btn mce-anchor-btn--danger';
						delBtn.textContent = isIt ? 'Elimina' : 'Delete';
						delBtn.title = item.isEmptyAnchor ?
							( isIt ? 'Rimuovi questa ancora vuota' : 'Remove this empty anchor' ) :
							( isIt ? 'Rimuovi solo l\'attributo ancora mantenendo il testo' : 'Remove anchor attribute while keeping text' );
						delBtn.addEventListener( 'click', function () {
							editingRowEl = null;
							confirmDeleteEl = item.el;
							renderItems();
						} );
						actionsCol.appendChild( delBtn );
					}

					topRow.appendChild( infoCol );
					topRow.appendChild( actionsCol );
					card.appendChild( topRow );

					// Box modifica inline
					if ( editingRowEl === item.el ) {
						var editBox = document.createElement( 'div' );
						editBox.className = 'mce-anchor-edit-box';

						var editRow = document.createElement( 'div' );
						editRow.className = 'mce-anchor-edit-row';

						var editInput = document.createElement( 'input' );
						editInput.type = 'text';
						editInput.className = 'mce-anchor-input';
						editInput.value = item.id;
						editInput.placeholder = isIt ? 'Nuovo ID ancora (es. sezione-1)' : 'New anchor ID (e.g. section-1)';

						var saveEditBtn = document.createElement( 'button' );
						saveEditBtn.type = 'button';
						saveEditBtn.className = 'mce-anchor-btn mce-anchor-btn--primary';
						saveEditBtn.textContent = isIt ? 'Salva ID' : 'Save ID';

						var cancelEditBtn = document.createElement( 'button' );
						cancelEditBtn.type = 'button';
						cancelEditBtn.className = 'mce-anchor-btn';
						cancelEditBtn.textContent = isIt ? 'Annulla' : 'Cancel';

						editRow.appendChild( editInput );
						editRow.appendChild( saveEditBtn );
						editRow.appendChild( cancelEditBtn );
						editBox.appendChild( editRow );

						var updateLinksCheckbox = null;
						if ( item.incomingLinksCount > 0 ) {
							var updateLinksLabel = document.createElement( 'label' );
							updateLinksLabel.className = 'mce-anchor-toggle-label';
							updateLinksCheckbox = document.createElement( 'input' );
							updateLinksCheckbox.type = 'checkbox';
							updateLinksCheckbox.checked = true;
							var updateLinksSpan = document.createElement( 'span' );
							updateLinksSpan.textContent = isIt ?
								'Aggiorna automaticamente i ' + item.incomingLinksCount + ' link "#' + item.id + '" nel documento' :
								'Automatically update ' + item.incomingLinksCount + ' "#' + item.id + '" link(s) in document';
							updateLinksLabel.appendChild( updateLinksCheckbox );
							updateLinksLabel.appendChild( updateLinksSpan );
							editBox.appendChild( updateLinksLabel );
						}

						var editErr = document.createElement( 'div' );
						editErr.className = 'mce-anchor-error';
						editErr.style.display = 'none';
						editBox.appendChild( editErr );

						var submitEdit = function () {
							var newId = normalizeAnchorIdValue( editInput.value );
							if ( ! isValidAnchorId( newId, item.el ) ) {
								editErr.textContent = isIt ? 'Inserisci un ID valido (non vuoto e non riservato).' : 'Please enter a valid anchor ID.';
								editErr.style.display = 'block';
								return;
							}
							var conflict = latestState.anchors.some( function ( other ) {
								return other.el !== item.el && other.id === newId;
							} );
							if ( conflict ) {
								editErr.textContent = isIt ? 'Esiste già un\'ancora con ID "#' + newId + '" nel documento.' : 'An anchor with ID "#' + newId + '" already exists in this document.';
								editErr.style.display = 'block';
								return;
							}

							var oldId = item.id;
							editor.undoManager.transact( function () {
								editor.dom.setAttrib( item.el, 'id', newId );
								if ( item.hasNameAttr ) {
									editor.dom.setAttrib( item.el, 'name', newId );
								}
								if ( item.tagName === 'a' && ! item.hasHref ) {
									editor.dom.addClass( item.el, 'mce-item-anchor' );
								}
								if ( updateLinksCheckbox && updateLinksCheckbox.checked && oldId !== newId ) {
									var docBody = editor.getBody();
									if ( docBody ) {
										var linksToUpdate = docBody.querySelectorAll( 'a[href]' );
										Array.prototype.forEach.call( linksToUpdate, function ( lk ) {
											if ( ( lk.getAttribute( 'href' ) || '' ).trim() === '#' + oldId ) {
												editor.dom.setAttrib( lk, 'href', '#' + newId );
											}
										} );
									}
								}
							} );

							editingRowEl = null;
							notifyAnchorEditorChanged( editor );
							renderItems();
						};

						saveEditBtn.addEventListener( 'click', submitEdit );
						editInput.addEventListener( 'keydown', function ( ev ) {
							if ( ev.key === 'Enter' ) {
								ev.preventDefault();
								submitEdit();
							}
						} );
						cancelEditBtn.addEventListener( 'click', function () {
							editingRowEl = null;
							renderItems();
						} );

						card.appendChild( editBox );
						window.setTimeout( function () {
							try {
								editInput.focus();
								editInput.select();
							} catch ( e ) {}
						}, 10 );
					}

					listEl.appendChild( card );
				} );
			}

			searchInput.addEventListener( 'input', function () {
				searchQuery = searchInput.value;
				clearSearchBtn.style.display = searchQuery ? 'block' : 'none';
				renderItems();
			} );

			clearSearchBtn.addEventListener( 'click', function () {
				searchQuery = '';
				searchInput.value = '';
				clearSearchBtn.style.display = 'none';
				renderItems();
				searchInput.focus();
			} );

			renderItems();
			window.setTimeout( function () {
				try {
					searchInput.focus();
				} catch ( e ) {}
			}, 15 );
		}

		function renderLinkTab() {
			var state = collectDocumentAnchors( editor );
			updateTabButtons( state.anchors.length );
			bodyEl.innerHTML = '';

			var errorBox = document.createElement( 'div' );
			errorBox.className = 'mce-anchor-error';
			errorBox.style.display = 'none';

			// Se stiamo modificando un link #ancora esistente, offri subito il salto all'ancora di destinazione
			var initialCleanId = initialHref.indexOf( '#' ) === 0 ? initialHref.substring( 1 ) : '';
			if ( editingLinkNode && initialCleanId ) {
				var targetMatch = null;
				for ( var ti = 0; ti < state.anchors.length; ti++ ) {
					if ( state.anchors[ ti ].id === initialCleanId ) {
						targetMatch = state.anchors[ ti ];
						break;
					}
				}
				if ( targetMatch ) {
					var jumpBanner = document.createElement( 'div' );
					jumpBanner.className = 'mce-anchor-edit-row';
					var jumpInfo = document.createElement( 'span' );
					jumpInfo.className = 'mce-anchor-hint';
					jumpInfo.textContent = isIt ? 'Questo link punta a "#' + initialCleanId + '":' : 'This link points to "#' + initialCleanId + '":';
					var jumpNowBtn = document.createElement( 'button' );
					jumpNowBtn.type = 'button';
					jumpNowBtn.className = 'mce-anchor-btn mce-anchor-btn--go';
					jumpNowBtn.textContent = isIt ? 'Vai all\'ancora' : 'Go to anchor';
					jumpNowBtn.addEventListener( 'click', function () {
						closeModal( false );
						jumpToAnchorElement( editor, targetMatch.el );
					} );
					jumpBanner.appendChild( jumpInfo );
					jumpBanner.appendChild( jumpNowBtn );
					bodyEl.appendChild( jumpBanner );
				}
			}

			var selectField = document.createElement( 'div' );
			selectField.className = 'mce-anchor-field';
			var selectLabel = document.createElement( 'label' );
			selectLabel.textContent = isIt ? 'Scegli un\'ancora presente nel documento:' : 'Choose an anchor in document:';
			var anchorSelect = document.createElement( 'select' );
			anchorSelect.className = 'mce-anchor-input';
			var defaultOpt = document.createElement( 'option' );
			defaultOpt.value = '';
			defaultOpt.textContent = state.anchors.length ?
				( isIt ? '-- Seleziona un\'ancora --' : '-- Select an anchor --' ) :
				( isIt ? '-- Nessuna ancora trovata nel documento --' : '-- No anchors found in document --' );
			anchorSelect.appendChild( defaultOpt );

			var seenOptionIds = {};
			function populateAnchorSelectOptions( anchorsList, selectedVal ) {
				anchorSelect.innerHTML = '';
				seenOptionIds = {};
				var defOpt = document.createElement( 'option' );
				defOpt.value = '';
				defOpt.textContent = anchorsList.length ?
					( isIt ? '-- Seleziona un\'ancora --' : '-- Select an anchor --' ) :
					( isIt ? '-- Nessuna ancora trovata nel documento --' : '-- No anchors found in document --' );
				anchorSelect.appendChild( defOpt );

				anchorsList.forEach( function ( a ) {
					if ( seenOptionIds[ a.id ] ) {
						return;
					}
					seenOptionIds[ a.id ] = true;
					var opt = document.createElement( 'option' );
					opt.value = '#' + a.id;
					opt.textContent = '#' + a.id + ( a.previewText ? ' — ' + a.previewText : '' );
					anchorSelect.appendChild( opt );
				} );

				if ( selectedVal && seenOptionIds[ selectedVal.replace( /^#/, '' ) ] ) {
					anchorSelect.value = '#' + selectedVal.replace( /^#/, '' );
				} else {
					anchorSelect.value = '';
				}
			}

			populateAnchorSelectOptions( state.anchors, initialHref );

			selectField.appendChild( selectLabel );
			selectField.appendChild( anchorSelect );
			bodyEl.appendChild( selectField );

			// Scheda dinamica per visualizzare, scorrere e modificare direttamente l'ancora selezionata
			var selectedAnchorBox = document.createElement( 'div' );
			selectedAnchorBox.className = 'mce-anchor-selected-card';
			selectedAnchorBox.style.display = 'none';
			bodyEl.appendChild( selectedAnchorBox );

			var targetField = document.createElement( 'div' );
			targetField.className = 'mce-anchor-field';
			var targetLabel = document.createElement( 'label' );
			targetLabel.textContent = isIt ? 'Destinazione link (es. #sezione-1):' : 'Link target (e.g. #section-1):';
			var targetInput = document.createElement( 'input' );
			targetInput.type = 'text';
			targetInput.className = 'mce-anchor-input';
			targetInput.value = initialHref;
			targetInput.placeholder = '#sezione-1';
			targetField.appendChild( targetLabel );
			targetField.appendChild( targetInput );
			bodyEl.appendChild( targetField );

			function renderSelectedAnchorBox( selectedId, shouldPreview, statusSuccessMsg ) {
				var cleanId = ( selectedId || '' ).replace( /^#+/, '' ).trim();
				if ( ! cleanId ) {
					selectedAnchorBox.style.display = 'none';
					selectedAnchorBox.innerHTML = '';
					return;
				}
				var latestState = collectDocumentAnchors( editor );
				updateTabButtons( latestState.anchors.length );
				var matched = null;
				for ( var mi = 0; mi < latestState.anchors.length; mi++ ) {
					if ( latestState.anchors[ mi ].id === cleanId ) {
						matched = latestState.anchors[ mi ];
						break;
					}
				}
				if ( ! matched ) {
					selectedAnchorBox.style.display = 'none';
					selectedAnchorBox.innerHTML = '';
					return;
				}

				if ( shouldPreview ) {
					previewAnchorInEditor( editor, matched.el );
				}

				selectedAnchorBox.style.display = 'flex';
				selectedAnchorBox.innerHTML = '';

				var headRow = document.createElement( 'div' );
				headRow.className = 'mce-anchor-selected-card__head';

				var metaCol = document.createElement( 'div' );
				metaCol.className = 'mce-anchor-selected-card__meta';
				var pill = document.createElement( 'span' );
				pill.className = 'mce-anchor-pill';
				pill.textContent = '⚓ #' + matched.id;
				var tagChip = document.createElement( 'span' );
				tagChip.className = 'mce-anchor-tag';
				tagChip.textContent = matched.tagName;
				metaCol.appendChild( pill );
				metaCol.appendChild( tagChip );
				if ( matched.previewText ) {
					var prevHint = document.createElement( 'span' );
					prevHint.className = 'mce-anchor-meta';
					prevHint.textContent = matched.previewText.length > 52 ? matched.previewText.slice( 0, 49 ) + '...' : matched.previewText;
					prevHint.title = matched.previewText;
					metaCol.appendChild( prevHint );
				}

				var cardActions = document.createElement( 'div' );
				cardActions.className = 'mce-anchor-selected-card__actions';

				var previewBtn = document.createElement( 'button' );
				previewBtn.type = 'button';
				previewBtn.className = 'mce-anchor-btn mce-anchor-btn--go';
				previewBtn.textContent = isIt ? 'Mostra' : 'Show';
				previewBtn.title = isIt ? 'Scorri alla pagina e evidenzia l\'ancora' : 'Scroll and highlight anchor';
				previewBtn.addEventListener( 'click', function () {
					previewAnchorInEditor( editor, matched.el );
				} );

				var goCloseBtn = document.createElement( 'button' );
				goCloseBtn.type = 'button';
				goCloseBtn.className = 'mce-anchor-btn';
				goCloseBtn.textContent = isIt ? 'Vai nell\'editor' : 'Go in editor';
				goCloseBtn.addEventListener( 'click', function () {
					closeModal( false );
					jumpToAnchorElement( editor, matched.el );
				} );

				cardActions.appendChild( previewBtn );
				cardActions.appendChild( goCloseBtn );
				headRow.appendChild( metaCol );
				headRow.appendChild( cardActions );
				selectedAnchorBox.appendChild( headRow );

				var editLabel = document.createElement( 'p' );
				editLabel.className = 'mce-anchor-selected-card__label';
				editLabel.textContent = isIt ? 'Modifica ancora selezionata direttamente qui:' : 'Edit selected anchor right here:';
				selectedAnchorBox.appendChild( editLabel );

				var inlineEditRow = document.createElement( 'div' );
				inlineEditRow.className = 'mce-anchor-edit-row';

				var inlineIdInput = document.createElement( 'input' );
				inlineIdInput.type = 'text';
				inlineIdInput.className = 'mce-anchor-input';
				inlineIdInput.value = matched.id;
				inlineIdInput.placeholder = isIt ? 'ID ancora' : 'Anchor ID';

				var saveAnchorBtn = document.createElement( 'button' );
				saveAnchorBtn.type = 'button';
				saveAnchorBtn.className = 'mce-anchor-btn mce-anchor-btn--primary';
				saveAnchorBtn.textContent = isIt ? 'Salva ancora' : 'Save anchor';

				var deleteConfirmActive = false;
				var delAnchorBtn = document.createElement( 'button' );
				delAnchorBtn.type = 'button';
				delAnchorBtn.className = 'mce-anchor-btn mce-anchor-btn--danger';
				delAnchorBtn.textContent = isIt ? 'Elimina' : 'Delete';

				inlineEditRow.appendChild( inlineIdInput );
				inlineEditRow.appendChild( saveAnchorBtn );
				inlineEditRow.appendChild( delAnchorBtn );
				selectedAnchorBox.appendChild( inlineEditRow );

				var autoUpdateLinksChk = null;
				if ( matched.incomingLinksCount > 0 ) {
					var updLabel = document.createElement( 'label' );
					updLabel.className = 'mce-anchor-toggle-label';
					autoUpdateLinksChk = document.createElement( 'input' );
					autoUpdateLinksChk.type = 'checkbox';
					autoUpdateLinksChk.checked = true;
					var updText = document.createElement( 'span' );
					updText.textContent = isIt ?
						'Aggiorna automaticamente i ' + matched.incomingLinksCount + ' link "#' + matched.id + '" nel documento' :
						'Automatically update ' + matched.incomingLinksCount + ' "#' + matched.id + '" link(s) in document';
					updLabel.appendChild( autoUpdateLinksChk );
					updLabel.appendChild( updText );
					selectedAnchorBox.appendChild( updLabel );
				}

				var cardErr = document.createElement( 'div' );
				cardErr.className = 'mce-anchor-error';
				cardErr.style.display = 'none';
				selectedAnchorBox.appendChild( cardErr );

				if ( statusSuccessMsg ) {
					var cardOk = document.createElement( 'div' );
					cardOk.className = 'mce-anchor-success';
					cardOk.textContent = statusSuccessMsg;
					selectedAnchorBox.appendChild( cardOk );
				}

				var handleSaveSelectedAnchor = function () {
					var newId = normalizeAnchorIdValue( inlineIdInput.value );
					if ( ! isValidAnchorId( newId, matched.el ) ) {
						cardErr.textContent = isIt ? 'Inserisci un ID valido (non vuoto e non riservato).' : 'Please enter a valid anchor ID.';
						cardErr.style.display = 'block';
						return;
					}
					var conflict = latestState.anchors.some( function ( other ) {
						return other.el !== matched.el && other.id === newId;
					} );
					if ( conflict ) {
						cardErr.textContent = isIt ? 'Esiste già un\'ancora con ID "#' + newId + '".' : 'Anchor ID "#' + newId + '" already exists.';
						cardErr.style.display = 'block';
						return;
					}

					var oldId = matched.id;
					editor.undoManager.transact( function () {
						editor.dom.setAttrib( matched.el, 'id', newId );
						if ( matched.hasNameAttr ) {
							editor.dom.setAttrib( matched.el, 'name', newId );
						}
						if ( matched.tagName === 'a' && ! matched.hasHref ) {
							editor.dom.addClass( matched.el, 'mce-item-anchor' );
						}
						if ( autoUpdateLinksChk && autoUpdateLinksChk.checked && oldId !== newId ) {
							var docBody = editor.getBody();
							if ( docBody ) {
								var linksToUpdate = docBody.querySelectorAll( 'a[href]' );
								Array.prototype.forEach.call( linksToUpdate, function ( lk ) {
									if ( ( lk.getAttribute( 'href' ) || '' ).trim() === '#' + oldId ) {
										editor.dom.setAttrib( lk, 'href', '#' + newId );
									}
								} );
							}
						}
					} );

					targetInput.value = '#' + newId;
					initialHref = '#' + newId;
					notifyAnchorEditorChanged( editor );

					var refreshed = collectDocumentAnchors( editor );
					populateAnchorSelectOptions( refreshed.anchors, '#' + newId );
					previewAnchorInEditor( editor, matched.el );
					renderSelectedAnchorBox(
						newId,
						false,
						isIt ? 'Ancora aggiornata a "#' + newId + '" ed evidenziata nel documento.' : 'Anchor updated to "#' + newId + '" and highlighted.'
					);
				};

				saveAnchorBtn.addEventListener( 'click', handleSaveSelectedAnchor );
				inlineIdInput.addEventListener( 'keydown', function ( ev ) {
					if ( ev.key === 'Enter' ) {
						ev.preventDefault();
						handleSaveSelectedAnchor();
					}
				} );

				delAnchorBtn.addEventListener( 'click', function () {
					if ( ! deleteConfirmActive ) {
						deleteConfirmActive = true;
						delAnchorBtn.textContent = isIt ? 'Conferma elimina' : 'Confirm delete';
						return;
					}
					var deletedId = matched.id;
					editor.undoManager.transact( function () {
						if ( matched.isEmptyAnchor && ! matched.hasHref ) {
							editor.dom.remove( matched.el, false );
						} else if ( matched.tagName === 'a' && ! matched.hasHref ) {
							editor.dom.remove( matched.el, true );
						} else {
							matched.el.removeAttribute( 'id' );
							matched.el.removeAttribute( 'name' );
							editor.dom.removeClass( matched.el, 'mce-item-anchor' );
							if ( matched.el.getAttribute( 'class' ) === '' ) {
								matched.el.removeAttribute( 'class' );
							}
						}
					} );
					notifyAnchorEditorChanged( editor );
					var afterDelete = collectDocumentAnchors( editor );
					updateTabButtons( afterDelete.anchors.length );
					if ( targetInput.value === '#' + deletedId ) {
						targetInput.value = '';
						initialHref = '';
					}
					populateAnchorSelectOptions( afterDelete.anchors, targetInput.value );
					renderSelectedAnchorBox( '', false );
				} );
			}

			anchorSelect.addEventListener( 'change', function () {
				if ( anchorSelect.value ) {
					targetInput.value = anchorSelect.value;
					initialHref = anchorSelect.value;
					renderSelectedAnchorBox( anchorSelect.value.replace( /^#+/, '' ), true );
				} else {
					renderSelectedAnchorBox( '', false );
				}
			} );

			if ( anchorSelect.value ) {
				renderSelectedAnchorBox( anchorSelect.value.replace( /^#+/, '' ), !! editingLinkNode );
			}

			var textField = document.createElement( 'div' );
			textField.className = 'mce-anchor-field';
			var textLabel = document.createElement( 'label' );
			textLabel.textContent = isIt ? 'Testo del link:' : 'Link text:';
			var textInput = document.createElement( 'input' );
			textInput.type = 'text';
			textInput.className = 'mce-anchor-input';
			textInput.value = initialLinkText;
			textInput.placeholder = isIt ? 'Es. Vai alla sezione...' : 'e.g. Go to section...';
			textField.appendChild( textLabel );
			textField.appendChild( textInput );
			bodyEl.appendChild( textField );

			bodyEl.appendChild( errorBox );

			var actionsRow = document.createElement( 'div' );
			actionsRow.className = 'mce-anchor-form-actions';

			if ( editingLinkNode ) {
				var unlinkBtn = document.createElement( 'button' );
				unlinkBtn.type = 'button';
				unlinkBtn.className = 'mce-anchor-btn mce-anchor-btn--danger';
				unlinkBtn.textContent = isIt ? 'Rimuovi Link' : 'Remove Link';
				unlinkBtn.addEventListener( 'click', function () {
					editor.undoManager.transact( function () {
						editor.dom.remove( editingLinkNode, true );
					} );
					notifyAnchorEditorChanged( editor );
					closeModal( true );
				} );
				actionsRow.appendChild( unlinkBtn );
			}

			var cancelBtn = document.createElement( 'button' );
			cancelBtn.type = 'button';
			cancelBtn.className = 'mce-anchor-btn';
			cancelBtn.textContent = isIt ? 'Annulla' : 'Cancel';
			cancelBtn.addEventListener( 'click', function () {
				closeModal( true );
			} );

			var submitBtn = document.createElement( 'button' );
			submitBtn.type = 'button';
			submitBtn.className = 'mce-anchor-btn mce-anchor-btn--primary';
			submitBtn.textContent = editingLinkNode ?
				( isIt ? 'Aggiorna Link' : 'Update Link' ) :
				( isIt ? 'Inserisci Link' : 'Insert Link' );

			var submitLink = function () {
				var hrefVal = ( targetInput.value || anchorSelect.value || '' ).trim();
				if ( ! hrefVal ) {
					errorBox.textContent = isIt ? 'Seleziona o inserisci una destinazione per il link.' : 'Select or enter a link target.';
					errorBox.style.display = 'block';
					return;
				}
				if ( hrefVal.indexOf( '#' ) !== 0 && ! /^[a-z][a-z0-9+.-]*:/i.test( hrefVal ) && hrefVal.indexOf( '/' ) !== 0 ) {
					hrefVal = '#' + normalizeAnchorIdValue( hrefVal );
				}
				var textVal = ( textInput.value || '' ).trim() || hrefVal;

				closeModal( false );
				restoreBookmark();

				editor.undoManager.transact( function () {
					if ( editingLinkNode && editingLinkNode.isConnected ) {
						editor.dom.setAttrib( editingLinkNode, 'href', hrefVal );
						// Pulizia da eventuale bug precedente: il link NON deve avere lo stesso id duplicato dell'ancora target
						var oldIdAttr = editingLinkNode.getAttribute( 'id' );
						if ( oldIdAttr && hrefVal === '#' + oldIdAttr ) {
							editingLinkNode.removeAttribute( 'id' );
							editor.dom.removeClass( editingLinkNode, 'mce-item-anchor' );
							if ( editingLinkNode.getAttribute( 'class' ) === '' ) {
								editingLinkNode.removeAttribute( 'class' );
							}
						}
						editingLinkNode.textContent = textVal;
						editor.selection.select( editingLinkNode );
					} else {
						var html = editor.dom.createHTML( 'a', { href: hrefVal }, editor.dom.encode( textVal ) );
						editor.insertContent( html );
					}
				} );
				notifyAnchorEditorChanged( editor );
			};

			submitBtn.addEventListener( 'click', submitLink );
			textInput.addEventListener( 'keydown', function ( ev ) {
				if ( ev.key === 'Enter' ) {
					ev.preventDefault();
					submitLink();
				}
			} );

			actionsRow.appendChild( cancelBtn );
			actionsRow.appendChild( submitBtn );
			bodyEl.appendChild( actionsRow );

			window.setTimeout( function () {
				try {
					if ( ! targetInput.value ) {
						targetInput.focus();
					} else {
						textInput.focus();
						textInput.select();
					}
				} catch ( e ) {}
			}, 15 );
		}

		function renderCreateTab() {
			var state = collectDocumentAnchors( editor );
			updateTabButtons( state.anchors.length );
			bodyEl.innerHTML = '';

			var idField = document.createElement( 'div' );
			idField.className = 'mce-anchor-field';
			var idLabel = document.createElement( 'label' );
			idLabel.textContent = isIt ? 'Nome / ID nuova ancora (es. sezione-1):' : 'New anchor name / ID (e.g. section-1):';
			var idInput = document.createElement( 'input' );
			idInput.type = 'text';
			idInput.className = 'mce-anchor-input';
			idInput.placeholder = isIt ? 'es. privacy-policy' : 'e.g. privacy-policy';
			if ( focusedAnchorId && ! blockParent ) {
				idInput.value = focusedAnchorId;
			}
			var hint = document.createElement( 'p' );
			hint.className = 'mce-anchor-hint';
			hint.textContent = isIt ?
				'Gli spazi verranno convertiti automaticamente in trattini (-). L\'ancora sarà visibile nell\'editor come badge ⚓ #id.' :
				'Spaces are automatically converted to hyphens (-). The anchor will appear in the editor as an ⚓ #id badge.';
			idField.appendChild( idLabel );
			idField.appendChild( idInput );
			idField.appendChild( hint );
			bodyEl.appendChild( idField );

			var attachToBlockCheckbox = null;
			var canAttachToBlock = !! ( blockParent && ! blockParent.getAttribute( 'id' ) && blockParent.tagName && blockParent.tagName.toLowerCase() !== 'body' );
			if ( canAttachToBlock ) {
				var blockTag = blockParent.tagName.toLowerCase();
				var attachLabel = document.createElement( 'label' );
				attachLabel.className = 'mce-anchor-toggle-label';
				attachToBlockCheckbox = document.createElement( 'input' );
				attachToBlockCheckbox.type = 'checkbox';
				attachToBlockCheckbox.checked = /^h[1-6]$/.test( blockTag );
				var attachSpan = document.createElement( 'span' );
				attachSpan.textContent = isIt ?
					'Assegna l\'ancora direttamente al blocco corrente (<' + blockTag + '>) invece di inserire un segnaposto vuoto' :
					'Assign anchor directly to current block (<' + blockTag + '>) instead of inserting an empty marker';
				attachLabel.appendChild( attachToBlockCheckbox );
				attachLabel.appendChild( attachSpan );
				bodyEl.appendChild( attachLabel );
			}

			var errorBox = document.createElement( 'div' );
			errorBox.className = 'mce-anchor-error';
			errorBox.style.display = 'none';
			bodyEl.appendChild( errorBox );

			var actionsRow = document.createElement( 'div' );
			actionsRow.className = 'mce-anchor-form-actions';

			var cancelBtn = document.createElement( 'button' );
			cancelBtn.type = 'button';
			cancelBtn.className = 'mce-anchor-btn';
			cancelBtn.textContent = isIt ? 'Annulla' : 'Cancel';
			cancelBtn.addEventListener( 'click', function () {
				closeModal( true );
			} );

			var createBtn = document.createElement( 'button' );
			createBtn.type = 'button';
			createBtn.className = 'mce-anchor-btn mce-anchor-btn--primary';
			createBtn.textContent = isIt ? 'Inserisci Ancora' : 'Insert Anchor';

			var submitCreate = function () {
				var newId = normalizeAnchorIdValue( idInput.value );
				if ( ! isValidAnchorId( newId ) ) {
					errorBox.textContent = isIt ? 'Inserisci un ID valido per l\'ancora.' : 'Please enter a valid anchor ID.';
					errorBox.style.display = 'block';
					return;
				}
				var latestState = collectDocumentAnchors( editor );
				var exists = latestState.anchors.some( function ( a ) {
					return a.id === newId;
				} );
				if ( exists ) {
					errorBox.textContent = isIt ? 'Esiste già un\'ancora con ID "#' + newId + '" nel documento.' : 'An anchor with ID "#' + newId + '" already exists.';
					errorBox.style.display = 'block';
					return;
				}

				closeModal( false );
				restoreBookmark();

				var createdNode = null;
				editor.undoManager.transact( function () {
					if ( attachToBlockCheckbox && attachToBlockCheckbox.checked && blockParent && blockParent.isConnected ) {
						editor.dom.setAttrib( blockParent, 'id', newId );
						createdNode = blockParent;
					} else {
						if ( editor.selection && typeof editor.selection.isCollapsed === 'function' && ! editor.selection.isCollapsed() ) {
							editor.selection.collapse( true );
						}
						var anchorHtml = editor.dom.createHTML( 'a', {
							id: newId,
							'class': 'mce-item-anchor'
						} );
						editor.insertContent( anchorHtml );
						var bodyNode = editor.getBody();
						if ( bodyNode ) {
							createdNode = bodyNode.querySelector( '[id="' + newId.replace( /["\\]/g, '\\$&' ) + '"]' );
						}
					}
				} );

				notifyAnchorEditorChanged( editor );
				if ( createdNode ) {
					jumpToAnchorElement( editor, createdNode );
				}
			};

			createBtn.addEventListener( 'click', submitCreate );
			idInput.addEventListener( 'keydown', function ( ev ) {
				if ( ev.key === 'Enter' ) {
					ev.preventDefault();
					submitCreate();
				}
			} );

			actionsRow.appendChild( cancelBtn );
			actionsRow.appendChild( createBtn );
			bodyEl.appendChild( actionsRow );

			window.setTimeout( function () {
				try {
					idInput.focus();
				} catch ( e ) {}
			}, 15 );
		}

		function renderActiveTab() {
			if ( activeTab === 'link' ) {
				renderLinkTab();
			} else if ( activeTab === 'create' ) {
				renderCreateTab();
			} else {
				renderListTab();
			}
		}

		tabListBtn.addEventListener( 'click', function () {
			activeTab = 'list';
			renderActiveTab();
		} );
		tabLinkBtn.addEventListener( 'click', function () {
			activeTab = 'link';
			renderActiveTab();
		} );
		tabCreateBtn.addEventListener( 'click', function () {
			activeTab = 'create';
			renderActiveTab();
		} );

		document.body.appendChild( overlay );
		renderActiveTab();
	}

	function openLinkAnchorDialog( editor, options ) {
		openAnchorManager( editor, options );
	}

	function syncTargetElement( editor ) {
		if ( ! editor ) {
			return;
		}
		try {
			editor.save();
		} catch ( e ) {}

		var el = typeof editor.getElement === 'function' ? editor.getElement() : null;
		if ( el ) {
			try {
				el.dispatchEvent( new Event( 'input', { bubbles: true } ) );
				el.dispatchEvent( new Event( 'change', { bubbles: true } ) );
			} catch ( err ) {
				var evt = document.createEvent( 'HTMLEvents' );
				evt.initEvent( 'change', true, true );
				el.dispatchEvent( evt );
			}
		}

		// Sincronizza lo stato del blocco Gutenberg tramite lo store React wp.data
		if ( window.wp && window.wp.data && typeof window.wp.data.dispatch === 'function' && typeof window.wp.data.select === 'function' ) {
			try {
				var blockEditor = window.wp.data.select( 'core/block-editor' );
				if ( blockEditor ) {
					var targetClientId = null;
					if ( editor.id && editor.id.indexOf( 'editor-' ) === 0 ) {
						var candidateId = editor.id.slice( 7 );
						var candidateBlock = typeof blockEditor.getBlock === 'function' ? blockEditor.getBlock( candidateId ) : null;
						if ( candidateBlock && candidateBlock.name === 'core/freeform' ) {
							targetClientId = candidateId;
						}
					}
					if ( ! targetClientId ) {
						var selectedBlock = blockEditor.getSelectedBlock();
						if ( selectedBlock && selectedBlock.clientId && selectedBlock.name === 'core/freeform' ) {
							targetClientId = selectedBlock.clientId;
						}
					}
					if ( targetClientId ) {
						var content = editor.getContent();
						var currentBlock = typeof blockEditor.getBlock === 'function' ? blockEditor.getBlock( targetClientId ) : null;
						var prevContent = currentBlock && currentBlock.attributes ? currentBlock.attributes.content : undefined;
						if ( content !== prevContent ) {
							window.wp.data.dispatch( 'core/block-editor' ).updateBlockAttributes(
								targetClientId,
								{ content: content }
							);
						}
					}
				}
			} catch ( err2 ) {}
		}
	}

	var originalSetup = userConfig.setup;
		config.setup = function ( editor ) {
			// Gestione sicura del throbber/overlay di caricamento per evitare che rimanga bloccato
			var throbberTimer = null;
			var clearThrobber = function () {
				try {
					var container = typeof editor.getContainer === 'function' ? editor.getContainer() : null;
					if ( container ) {
						container.classList.remove( 'tox-tinymce--busy' );
						container.removeAttribute( 'aria-busy' );
						var ths = container.querySelectorAll( '.tox-throbber' );
						Array.prototype.forEach.call( ths, function ( th ) {
							th.style.display = 'none';
							th.style.pointerEvents = 'none';
							th.removeAttribute( 'aria-busy' );
						} );
					}
				} catch ( errTh ) {}
			};

			var origSetProgressState = editor.setProgressState;
			editor.setProgressState = function ( state, time ) {
				if ( typeof origSetProgressState === 'function' ) {
					try {
						origSetProgressState.call( editor, state, time );
					} catch ( eState ) {}
				}
				window.clearTimeout( throbberTimer );
				if ( state ) {
					throbberTimer = window.setTimeout( function () {
						clearThrobber();
					}, 800 );
				} else {
					clearThrobber();
				}
			};

			// Tracciamento avanzato dello stato delle modifiche (isContentDirty)
			var initialContent = '';
			var isContentDirty = false;

			function checkHasUnsavedChanges() {
				if ( ! isContentDirty ) {
					if ( typeof editor.isDirty === 'function' && ! editor.isDirty() ) {
						return false;
					}
				}
				try {
					var current = editor.getContent();
					if ( current === initialContent ) {
						isContentDirty = false;
						if ( typeof editor.setDirty === 'function' ) {
							editor.setDirty( false );
						}
						return false;
					}
				} catch ( e ) {}
				return true;
			}

			var darkContrastTimer = null;
			var scheduleDarkContrast = function ( delay ) {
				window.clearTimeout( darkContrastTimer );
				darkContrastTimer = window.setTimeout( function () {
					applyDarkContrastAdjustments( editor );
					tagPlaylistEmbedsInEditor( editor );
				}, typeof delay === 'number' ? delay : 140 );
			};

			// Sincronizzazione e tracciamento modifiche utente
			editor.on( 'keyup change paste input undo redo', function () {
				isContentDirty = true;
				syncTargetElement( editor );
				scheduleDarkContrast( 180 );
			} );

			editor.on( 'ExecCommand blur', function () {
				syncTargetElement( editor );
				scheduleDarkContrast( 80 );
			} );

			editor.on( 'remove detach BeforeUnload', function () {
				if ( isContentDirty ) {
					syncTargetElement( editor );
				}
			} );

			var isIt = settings.isItalian !== undefined ? !! settings.isItalian : ( ( document.documentElement.lang || navigator.language || '' ).toLowerCase().indexOf( 'it' ) === 0 );

			// Registra il pulsante e la voce di menu "Salva" / "Save"
			editor.ui.registry.addButton( 'wp_save', {
				text: isIt ? 'Salva' : 'Save',
				icon: 'save',
				tooltip: isIt ? 'Salva le modifiche e sincronizza il contenuto' : 'Save changes and sync content',
				onAction: function () {
					syncTargetElement( editor );
					isContentDirty = false;
					if ( typeof editor.setDirty === 'function' ) {
						editor.setDirty( false );
					}
					try {
						initialContent = editor.getContent();
					} catch ( e ) {}
					if ( editor.notificationManager ) {
						editor.notificationManager.open( {
							text: isIt ? 'Contenuto salvato con successo!' : 'Content saved successfully!',
							type: 'success',
							timeout: 2000
						} );
					}
				}
			} );

			editor.ui.registry.addMenuItem( 'wp_save', {
				text: isIt ? 'Salva contenuto' : 'Save content',
				icon: 'save',
				onAction: function () {
					syncTargetElement( editor );
					isContentDirty = false;
					if ( typeof editor.setDirty === 'function' ) {
						editor.setDirty( false );
					}
					try {
						initialContent = editor.getContent();
					} catch ( e ) {}
				}
			} );

			// Registra il pulsante e la voce di menu "Aggiungi media" / "Add media"
			editor.ui.registry.addButton( 'wp_add_media', {
				text: isIt ? 'Aggiungi media' : 'Add media',
				icon: 'image',
				tooltip: isIt ? 'Aggiungi media (Libreria Media WordPress)' : 'Add media (WordPress Media Library)',
				onAction: function () {
					openWpMediaFrame( editor );
				}
			} );

			editor.ui.registry.addMenuItem( 'wp_add_media', {
				text: isIt ? 'Aggiungi media (Libreria WP)...' : 'Add media (WP Library)...',
				icon: 'image',
				onAction: function () {
					openWpMediaFrame( editor );
				}
			} );

			function isAnchorElement( el ) {
				if ( ! el || ! editor.dom ) {
					return false;
				}
				var node = editor.dom.getParent( el, 'a, .mce-item-anchor' );
				if ( ! node ) {
					return false;
				}

				// Elemento con classe mce-item-anchor (generato per le ancore)
				if ( editor.dom.hasClass( node, 'mce-item-anchor' ) ) {
					return true;
				}

				var href = node.getAttribute( 'href' );

				// Se non ha href (o è vuoto), ma ha un id o name, è un'ancora di destinazione (bookmark)
				if ( href === null || href === '' || typeof href === 'undefined' ) {
					if ( node.getAttribute( 'id' ) || node.getAttribute( 'name' ) ) {
						return true;
					}
					return false;
				}

				// Se ha href e inizia con '#' (es. #sezione1), è un link ad un'ancora
				if ( typeof href === 'string' && href.trim().charAt( 0 ) === '#' ) {
					return true;
				}

				return false;
			}

			// Registra pulsante, voci di menu e scorciatoia per "Cerca / Link ancora"
			editor.ui.registry.addToggleButton( 'link_anchor', {
				text: isIt ? 'Cerca / Link ancora' : 'Find / Link anchor',
				icon: 'search',
				tooltip: isIt ? 'Cerca, visualizza, modifica o collega ancore nel documento (Ctrl+Shift+A)' : 'Search, view, edit or link anchors in document (Ctrl+Shift+A)',
				onAction: function () {
					openAnchorManager( editor );
				},
				onSetup: function ( buttonApi ) {
					var nodeChangeHandler = function ( e ) {
						try {
							var isAnchor = isAnchorElement( e.element );
							if ( buttonApi && typeof buttonApi.setActive === 'function' ) {
								buttonApi.setActive( !! isAnchor );
							}
						} catch ( err ) {}
					};
					editor.on( 'NodeChange', nodeChangeHandler );
					return function () {
						editor.off( 'NodeChange', nodeChangeHandler );
					};
				}
			} );

			editor.ui.registry.addButton( 'find_anchors', {
				text: isIt ? 'Cerca ancore' : 'Find anchors',
				icon: 'search',
				tooltip: isIt ? 'Cerca e gestisci tutte le ancore nel documento (Ctrl+Shift+A)' : 'Find and manage all anchors in document (Ctrl+Shift+A)',
				onAction: function () {
					openAnchorManager( editor, { tab: 'list' } );
				}
			} );

			editor.ui.registry.addMenuItem( 'link_anchor', {
				text: isIt ? 'Link ad ancora...' : 'Anchor link...',
				icon: 'link',
				onAction: function () {
					openAnchorManager( editor, { tab: 'link' } );
				}
			} );

			editor.ui.registry.addMenuItem( 'find_anchors', {
				text: isIt ? 'Trova e gestisci ancore...' : 'Find & manage anchors...',
				icon: 'search',
				shortcut: 'Meta+Shift+A',
				onAction: function () {
					openAnchorManager( editor, { tab: 'list' } );
				}
			} );

			if ( typeof editor.addShortcut === 'function' ) {
				editor.addShortcut( 'Meta+Shift+A', isIt ? 'Trova e gestisci ancore' : 'Find and manage anchors', function () {
					openAnchorManager( editor, { tab: 'list' } );
				} );
			}

			// Intercetta il comando mceAnchor (da CDN o tastiera) per aprire la nuova Gestione Ancore nella scheda Crea
			editor.on( 'BeforeExecCommand', function ( e ) {
				if ( e && typeof e.command === 'string' && e.command.toLowerCase() === 'mceanchor' ) {
					e.preventDefault();
					openAnchorManager( editor, { tab: 'create' } );
				}
			} );

			function getSelectedImageNode() {
				var selected = editor.selection.getNode();
				if ( ! selected ) return null;
				if ( selected.nodeName === 'IMG' ) return selected;
				if ( editor.dom.is( selected, 'figure.image' ) ) return selected;
				return editor.dom.getParent( selected, 'img, figure.image' );
			}

			function applyImageAlignment( imgNode, align ) {
				if ( ! imgNode ) return;
				editor.undoManager.transact( function () {
					var target = imgNode;
					var figure = editor.dom.getParent( target, 'figure' );
					var elToStyle = figure || target;

					editor.dom.removeClass( elToStyle, 'alignleft alignright aligncenter alignnone' );
					if ( target !== elToStyle ) {
						editor.dom.removeClass( target, 'alignleft alignright aligncenter alignnone' );
					}

					if ( align === 'left' ) {
						editor.dom.addClass( elToStyle, 'alignleft' );
						editor.dom.setStyle( elToStyle, 'float', 'left' );
						editor.dom.setStyle( elToStyle, 'margin', '0.5em 1.5em 0.5em 0' );
						editor.dom.setStyle( elToStyle, 'display', '' );
						editor.dom.setStyle( elToStyle, 'clear', '' );
					} else if ( align === 'right' ) {
						editor.dom.addClass( elToStyle, 'alignright' );
						editor.dom.setStyle( elToStyle, 'float', 'right' );
						editor.dom.setStyle( elToStyle, 'margin', '0.5em 0 0.5em 1.5em' );
						editor.dom.setStyle( elToStyle, 'display', '' );
						editor.dom.setStyle( elToStyle, 'clear', '' );
					} else if ( align === 'center' ) {
						editor.dom.addClass( elToStyle, 'aligncenter' );
						editor.dom.setStyle( elToStyle, 'float', 'none' );
						editor.dom.setStyle( elToStyle, 'display', 'block' );
						editor.dom.setStyle( elToStyle, 'marginLeft', 'auto' );
						editor.dom.setStyle( elToStyle, 'marginRight', 'auto' );
						editor.dom.setStyle( elToStyle, 'clear', 'both' );
					} else {
						editor.dom.addClass( elToStyle, 'alignnone' );
						editor.dom.setStyle( elToStyle, 'float', 'none' );
						editor.dom.setStyle( elToStyle, 'margin', '' );
						editor.dom.setStyle( elToStyle, 'display', '' );
						editor.dom.setStyle( elToStyle, 'clear', '' );
					}

					editor.nodeChanged();
					syncTargetElement( editor );
				} );
			}

			// Intercetta i comandi di allineamento standard della toolbar (JustifyLeft, etc.) quando un'immagine è selezionata
			editor.on( 'BeforeExecCommand', function ( e ) {
				var cmd = ( e.command || '' ).toLowerCase();
				if ( cmd === 'justifyleft' || cmd === 'justifyright' || cmd === 'justifycenter' || cmd === 'justifynone' ) {
					var img = getSelectedImageNode();
					if ( img ) {
						e.preventDefault();
						if ( cmd === 'justifyleft' ) {
							applyImageAlignment( img, 'left' );
						} else if ( cmd === 'justifyright' ) {
							applyImageAlignment( img, 'right' );
						} else if ( cmd === 'justifycenter' ) {
							applyImageAlignment( img, 'center' );
						} else {
							applyImageAlignment( img, 'none' );
						}
					}
				}
			} );

			// Registra i pulsanti per l'allineamento immagini nella toolbar contestuale
			editor.ui.registry.addToggleButton( 'mce_img_align_left', {
				icon: 'align-left',
				tooltip: isIt ? 'Allinea a sinistra (testo a destra)' : 'Align left (wrap text)',
				onAction: function () {
					var node = getSelectedImageNode();
					if ( node ) {
						applyImageAlignment( node, 'left' );
					}
				},
				onSetup: function ( buttonApi ) {
					var handler = function () {
						var node = getSelectedImageNode();
						if ( buttonApi && typeof buttonApi.setActive === 'function' ) {
							buttonApi.setActive( !! ( node && ( editor.dom.hasClass( node, 'alignleft' ) || editor.dom.getStyle( node, 'float' ) === 'left' ) ) );
						}
					};
					editor.on( 'NodeChange', handler );
					return function () {
						editor.off( 'NodeChange', handler );
					};
				}
			} );

			editor.ui.registry.addToggleButton( 'mce_img_align_center', {
				icon: 'align-center',
				tooltip: isIt ? 'Al centro' : 'Align center',
				onAction: function () {
					var node = getSelectedImageNode();
					if ( node ) {
						applyImageAlignment( node, 'center' );
					}
				},
				onSetup: function ( buttonApi ) {
					var handler = function () {
						var node = getSelectedImageNode();
						if ( buttonApi && typeof buttonApi.setActive === 'function' ) {
							buttonApi.setActive( !! ( node && ( editor.dom.hasClass( node, 'aligncenter' ) || ( editor.dom.getStyle( node, 'display' ) === 'block' && editor.dom.getStyle( node, 'margin-left' ) === 'auto' ) ) ) );
						}
					};
					editor.on( 'NodeChange', handler );
					return function () {
						editor.off( 'NodeChange', handler );
					};
				}
			} );

			editor.ui.registry.addToggleButton( 'mce_img_align_right', {
				icon: 'align-right',
				tooltip: isIt ? 'Allinea a destra (testo a sinistra)' : 'Align right (wrap text)',
				onAction: function () {
					var node = getSelectedImageNode();
					if ( node ) {
						applyImageAlignment( node, 'right' );
					}
				},
				onSetup: function ( buttonApi ) {
					var handler = function () {
						var node = getSelectedImageNode();
						if ( buttonApi && typeof buttonApi.setActive === 'function' ) {
							buttonApi.setActive( !! ( node && ( editor.dom.hasClass( node, 'alignright' ) || editor.dom.getStyle( node, 'float' ) === 'right' ) ) );
						}
					};
					editor.on( 'NodeChange', handler );
					return function () {
						editor.off( 'NodeChange', handler );
					};
				}
			} );

			editor.ui.registry.addToggleButton( 'mce_img_align_none', {
				icon: 'align-none',
				tooltip: isIt ? 'Nessun allineamento (in linea)' : 'No alignment (inline)',
				onAction: function () {
					var node = getSelectedImageNode();
					if ( node ) {
						applyImageAlignment( node, 'none' );
					}
				},
				onSetup: function ( buttonApi ) {
					var handler = function () {
						var node = getSelectedImageNode();
						if ( buttonApi && typeof buttonApi.setActive === 'function' ) {
							var isAligned = node && (
								editor.dom.hasClass( node, 'alignleft' ) ||
								editor.dom.hasClass( node, 'alignright' ) ||
								editor.dom.hasClass( node, 'aligncenter' ) ||
								editor.dom.getStyle( node, 'float' ) === 'left' ||
								editor.dom.getStyle( node, 'float' ) === 'right' ||
								editor.dom.getStyle( node, 'display' ) === 'block'
							);
							buttonApi.setActive( !! ( node && ! isAligned ) );
						}
					};
					editor.on( 'NodeChange', handler );
					return function () {
						editor.off( 'NodeChange', handler );
					};
				}
			} );

			editor.ui.registry.addButton( 'mce_img_edit', {
				icon: 'image',
				tooltip: isIt ? 'Modifica immagine' : 'Edit image',
				onAction: function () {
					editor.execCommand( 'mceImage' );
				}
			} );

			if ( settings.enableImageAlignment !== false ) {
				editor.ui.registry.addContextToolbar( 'imagealignment', {
					predicate: function ( node ) {
						return !! ( node && ( node.nodeName === 'IMG' || editor.dom.is( node, 'figure.image' ) || editor.dom.getParent( node, 'img, figure.image' ) ) );
					},
					items: 'mce_img_align_left mce_img_align_center mce_img_align_right mce_img_align_none | mce_img_edit',
					position: 'node',
					scope: 'node'
				} );
			}

			// Context toolbar rapida al clic su un'ancora o un link ad ancora (#)
			function getSelectedAnchorTargetLink() {
				var selNode = editor.selection ? editor.selection.getNode() : null;
				if ( ! selNode || ! editor.dom ) {
					return null;
				}
				var linkEl = editor.dom.getParent( selNode, 'a[href]' );
				if ( linkEl ) {
					var href = ( linkEl.getAttribute( 'href' ) || '' ).trim();
					if ( href.indexOf( '#' ) === 0 && href.length > 1 ) {
						return { linkEl: linkEl, targetId: href.substring( 1 ) };
					}
				}
				return null;
			}

			editor.ui.registry.addButton( 'mce_anchor_ctx_goto', {
				text: isIt ? 'Vai all\'ancora' : 'Go to anchor',
				tooltip: isIt ? 'Scorri subito all\'ancora di destinazione nel documento' : 'Jump to target anchor in document',
				onAction: function () {
					var info = getSelectedAnchorTargetLink();
					if ( ! info ) {
						openAnchorManager( editor, { tab: 'list' } );
						return;
					}
					var state = collectDocumentAnchors( editor );
					var found = null;
					for ( var ai = 0; ai < state.anchors.length; ai++ ) {
						if ( state.anchors[ ai ].id === info.targetId ) {
							found = state.anchors[ ai ];
							break;
						}
					}
					if ( found ) {
						jumpToAnchorElement( editor, found.el );
					} else {
						openAnchorManager( editor, { tab: 'list' } );
					}
				}
			} );

			editor.ui.registry.addButton( 'mce_anchor_ctx_manage', {
				icon: 'search',
				text: isIt ? 'Modifica / Cerca ancore' : 'Edit / Find anchors',
				tooltip: isIt ? 'Apri Gestione Ancore' : 'Open Anchor Manager',
				onAction: function () {
					var selNode = editor.selection ? editor.selection.getNode() : null;
					var anchorTarget = ( selNode && editor.dom ) ? editor.dom.getParent( selNode, 'a.mce-item-anchor, span.mce-item-anchor, a[id]:not([href]), a[id][href=""], a[name]:not([href]), a[name][href=""]' ) : null;
					if ( anchorTarget ) {
						openAnchorManager( editor, { tab: 'list', editTarget: anchorTarget } );
					} else {
						openAnchorManager( editor );
					}
				}
			} );

			editor.ui.registry.addContextToolbar( 'anchoractions', {
				predicate: function ( node ) {
					if ( ! node || ! editor.dom ) {
						return false;
					}
					if ( editor.dom.getParent( node, 'a.mce-item-anchor, span.mce-item-anchor, a[id]:not([href]), a[id][href=""], a[name]:not([href]), a[name][href=""], a[href^="#"]' ) ) {
						return true;
					}
					var blockWithId = editor.dom.getParent( node, '[id]' );
					return !! ( blockWithId && isValidAnchorId( blockWithId.getAttribute( 'id' ), blockWithId ) );
				},
				items: 'mce_anchor_ctx_goto mce_anchor_ctx_manage',
				position: 'node',
				scope: 'node'
			} );

			// Seleziona il nodo dell'ancora o del link al clic
			editor.on( 'click', function ( e ) {
				var anchorNode = editor.dom.getParent( e.target, 'a[href],a[name],a[id],.mce-item-anchor' );
				if ( anchorNode ) {
					editor.selection.select( anchorNode );
				}
			} );

			// Apri finestra di gestione quando si fa doppio clic su un'ancora dedicata o un link ad ancora
			editor.on( 'dblclick', function ( e ) {
				var targetAnchor = editor.dom.getParent( e.target, 'a.mce-item-anchor, span.mce-item-anchor, a[id]:not([href]), a[id][href=""], a[name]:not([href]), a[name][href=""]' );
				if ( targetAnchor ) {
					e.preventDefault();
					editor.selection.select( targetAnchor );
					openAnchorManager( editor, { tab: 'list', editTarget: targetAnchor } );
					return;
				}
				var anchorLink = editor.dom.getParent( e.target, 'a[href^="#"]' );
				if ( anchorLink ) {
					e.preventDefault();
					editor.selection.select( anchorLink );
					openAnchorManager( editor, { tab: 'link' } );
					return;
				}
				var normalLink = editor.dom.getParent( e.target, 'a[href]' );
				if ( normalLink ) {
					e.preventDefault();
					editor.execCommand( 'mceLink' );
				}
			} );

			// Preserva e rende visibili tutte le ancore preesistenti già al caricamento del documento
			editor.on( 'PreInit', function () {
				try {
					if ( editor.schema && typeof editor.schema.getElementRule === 'function' ) {
						var aRule = editor.schema.getElementRule( 'a' );
						if ( aRule ) {
							aRule.removeEmpty = false;
						}
						var spanRule = editor.schema.getElementRule( 'span' );
						if ( spanRule ) {
							spanRule.removeEmpty = false;
							spanRule.removeEmptyAttrs = false;
						}
					}

					if ( editor.parser && typeof editor.parser.addNodeFilter === 'function' ) {
						editor.parser.addNodeFilter( 'a,span', function ( nodes ) {
							for ( var ni = 0; ni < nodes.length; ni++ ) {
								var node = nodes[ ni ];
								if ( ! node || typeof node.attr !== 'function' ) {
									continue;
								}
								var nid = ( node.attr( 'id' ) || '' ).trim();
								var nname = ( node.attr( 'name' ) || '' ).trim();
								var nhref = node.attr( 'href' );
								if ( node.name === 'a' ) {
									if ( ( ! nhref || nhref === '' ) && isValidAnchorId( nid || nname ) ) {
										var cls = node.attr( 'class' ) || '';
										if ( ! /\bmce-item-anchor\b/.test( cls ) ) {
											node.attr( 'class', cls ? ( cls + ' mce-item-anchor' ) : 'mce-item-anchor' );
											node.attr( 'data-mce-auto-anchor', '1' );
										}
									}
								} else if ( node.name === 'span' && isValidAnchorId( nid ) && ! node.firstChild ) {
									var scls = node.attr( 'class' ) || '';
									if ( ! /\bmce-item-anchor\b/.test( scls ) ) {
										node.attr( 'class', scls ? ( scls + ' mce-item-anchor' ) : 'mce-item-anchor' );
										node.attr( 'data-mce-auto-anchor', '1' );
									}
								}
							}
						} );
					}

					if ( editor.serializer && typeof editor.serializer.addNodeFilter === 'function' ) {
						editor.serializer.addNodeFilter( 'a,span', function ( nodes ) {
							for ( var si = 0; si < nodes.length; si++ ) {
								var snode = nodes[ si ];
								if ( ! snode || typeof snode.attr !== 'function' ) {
									continue;
								}
								if ( snode.attr( 'data-mce-auto-anchor' ) === '1' ) {
									snode.attr( 'data-mce-auto-anchor', null );
									var scls = ( snode.attr( 'class' ) || '' ).replace( /\bmce-item-anchor\b/g, '' ).replace( /\s+/g, ' ' ).trim();
									snode.attr( 'class', scls || null );
								}
							}
						} );
					}
					if ( editor.serializer && typeof editor.serializer.addAttributeFilter === 'function' ) {
						editor.serializer.addAttributeFilter( 'data-mce-dc,data-mce-yt-playlist', function ( nodes ) {
							for ( var ai = 0; ai < nodes.length; ai++ ) {
								if ( nodes[ ai ] && typeof nodes[ ai ].attr === 'function' ) {
									nodes[ ai ].attr( 'data-mce-dc', null );
									nodes[ ai ].attr( 'data-mce-yt-playlist', null );
								}
							}
						} );
					}
				} catch ( errPreInit ) {}
			} );

			// Pulizia automatica del throbber, stili inline ancore, contrasto dark mode e badge playlist
			editor.on( 'init PostRender LoadContent SetContent', function () {
				clearThrobber();
				ensureInlineAnchorStyles( editor );
				applyAnchorBadgesVisibility( editor );
				tagPlaylistEmbedsInEditor( editor );
				applyDarkContrastAdjustments( editor );
				window.setTimeout( function () {
					ensureInlineAnchorStyles( editor );
					applyAnchorBadgesVisibility( editor );
					tagPlaylistEmbedsInEditor( editor );
					applyDarkContrastAdjustments( editor );
				}, 60 );
				window.setTimeout( clearThrobber, 100 );
				window.setTimeout( clearThrobber, 500 );
				window.setTimeout( clearThrobber, 1000 );
			} );

			// Integrazione avanzata con i popup / modal di Gutenberg
			editor.on( 'init', function () {
				clearThrobber();
				ensureInlineAnchorStyles( editor );
				applyAnchorBadgesVisibility( editor );
				try {
					initialContent = editor.getContent();
				} catch ( e ) {
					initialContent = '';
				}
				isContentDirty = false;
				if ( typeof editor.setDirty === 'function' ) {
					editor.setDirty( false );
				}
				if ( ! editor.inline ) {
					syncTargetElement( editor );
				}

				var checkModal = function () {
					var container = typeof editor.getContainer === 'function' ? editor.getContainer() : null;
					if ( ! container ) return;

					var modalFrame = container.closest( '.components-modal__frame, .block-library-classic__modal, .block-editor-freeform-modal' );
					if ( ! modalFrame ) {
						var modalContent = container.closest( '.components-modal__content' );
						if ( modalContent ) {
							modalFrame = modalContent.closest( '.components-modal__frame' ) || modalContent.parentElement;
						}
					}

					if ( modalFrame ) {
						var header = modalFrame.querySelector( '.components-modal__header' );
						if ( header && ! header.querySelector( '.mce-modal-header-anchors-btn' ) ) {
							var anchorsBtn = document.createElement( 'button' );
							anchorsBtn.type = 'button';
							anchorsBtn.className = 'components-button is-secondary mce-modal-header-anchors-btn';
							anchorsBtn.textContent = isIt ? '🔍 Cerca ancore' : '🔍 Find anchors';
							anchorsBtn.title = isIt ? 'Trova, evidenzia e modifica le ancore nel contenuto (Ctrl+Shift+A)' : 'Find, highlight and edit anchors in content (Ctrl+Shift+A)';

							anchorsBtn.addEventListener( 'click', function ( e ) {
								e.preventDefault();
								e.stopPropagation();
								openAnchorManager( editor, { tab: 'list' } );
							} );

							var existingSaveOrClose = header.querySelector( '.mce-modal-header-save-btn, button.components-modal__close-button, button[aria-label*="Close"], button[aria-label*="Chiudi"], .components-button.has-icon' );
							if ( existingSaveOrClose ) {
								header.insertBefore( anchorsBtn, existingSaveOrClose );
							} else {
								header.appendChild( anchorsBtn );
							}
						}

						// Aggiunge il pulsante primario "Salva" / "Save" nella header del popup Gutenberg
						if ( header && ! header.querySelector( '.mce-modal-header-save-btn' ) ) {
							var saveBtn = document.createElement( 'button' );
							saveBtn.type = 'button';
							saveBtn.className = 'components-button is-primary mce-modal-header-save-btn';
							saveBtn.textContent = isIt ? 'Salva' : 'Save';

							saveBtn.addEventListener( 'click', function ( e ) {
								e.preventDefault();
								e.stopPropagation();
								syncTargetElement( editor );
								isContentDirty = false;
								if ( typeof editor.setDirty === 'function' ) {
									editor.setDirty( false );
								}
								try {
									initialContent = editor.getContent();
								} catch ( err ) {}

								var origText = saveBtn.textContent;
								saveBtn.textContent = isIt ? 'Salvato!' : 'Saved!';
								saveBtn.disabled = true;
								window.setTimeout( function () {
									saveBtn.textContent = origText;
									saveBtn.disabled = false;
								}, 1500 );

								if ( editor.notificationManager ) {
									editor.notificationManager.open( {
										text: isIt ? 'Contenuto salvato con successo!' : 'Content saved successfully!',
										type: 'success',
										timeout: 2000
									} );
								}
							} );

							var closeBtn = header.querySelector( 'button.components-modal__close-button, button[aria-label*="Close"], button[aria-label*="Chiudi"], .components-button.has-icon' );
							if ( closeBtn ) {
								header.insertBefore( saveBtn, closeBtn );
							} else {
								header.appendChild( saveBtn );
							}
						}

						// Intercetta il click sul pulsante di chiusura 'X' o sfondo overlay
						var closeTargets = modalFrame.querySelectorAll( '.components-modal__header button, button.components-modal__close-button, button[aria-label*="Close"], button[aria-label*="Chiudi"]' );
						var overlay = modalFrame.parentElement ? modalFrame.parentElement.querySelector( '.components-modal__screen-overlay' ) : null;

						var handleModalCloseAttempt = function ( e ) {
							// Se NON ci sono modifiche non salvate, NON viene mostrato alcun avviso!
							if ( checkHasUnsavedChanges() ) {
								var msg = isIt ?
									'Ci sono modifiche non salvate nell\'editor.\n\nDesideri SALVARE le modifiche prima di chiudere?\n\n• Premi OK per salvare ed uscire.\n• Premi Annulla per uscire senza salvare.' :
									'There are unsaved changes in the editor.\n\nDo you want to SAVE your changes before closing?\n\n• Click OK to save and exit.\n• Click Cancel to exit without saving.';

								var userSaveChoice = window.confirm( msg );
								if ( userSaveChoice ) {
									syncTargetElement( editor );
									isContentDirty = false;
									if ( typeof editor.setDirty === 'function' ) {
										editor.setDirty( false );
									}
									try {
										initialContent = editor.getContent();
									} catch ( err ) {}
								} else {
									// L'UTENTE HA PREMUTO ANNULLA: NON salvare e RIPRISTINA il contenuto iniziale!
									isContentDirty = false;
									if ( typeof editor.setDirty === 'function' ) {
										editor.setDirty( false );
									}

									// 1. Ripristina la textarea target
									var el = typeof editor.getElement === 'function' ? editor.getElement() : null;
									if ( el ) {
										el.value = initialContent;
									}

									// 2. Ripristina lo store del blocco Gutenberg React
									if ( window.wp && window.wp.data && typeof window.wp.data.dispatch === 'function' && typeof window.wp.data.select === 'function' ) {
										try {
											var blockEditor = window.wp.data.select( 'core/block-editor' );
											if ( blockEditor ) {
												var selectedBlock = blockEditor.getSelectedBlock();
												if ( selectedBlock && selectedBlock.clientId ) {
													window.wp.data.dispatch( 'core/block-editor' ).updateBlockAttributes(
														selectedBlock.clientId,
														{ content: initialContent }
													);
												}
											}
										} catch ( errRevert ) {}
									}

									// 3. Ripristina il contenuto in TinyMCE
									try {
										editor.setContent( initialContent );
									} catch ( errSet ) {}
								}
							}
						};

						Array.prototype.forEach.call( closeTargets, function ( btn ) {
							if ( btn.classList.contains( 'mce-modal-header-save-btn' ) || btn.classList.contains( 'mce-modal-header-anchors-btn' ) ) {
								return;
							}
							if ( btn.getAttribute( 'aria-label' ) && btn.getAttribute( 'aria-label' ).toLowerCase().indexOf( 'screen' ) !== -1 ) {
								return;
							}
							if ( btn.dataset.mceCloseWarnHandler === '1' ) {
								return;
							}
							btn.dataset.mceCloseWarnHandler = '1';
							btn.addEventListener( 'click', handleModalCloseAttempt, true );
						} );

						if ( overlay && overlay.dataset.mceCloseWarnHandler !== '1' ) {
							overlay.dataset.mceCloseWarnHandler = '1';
							overlay.addEventListener( 'click', handleModalCloseAttempt, true );
						}
					}
				};

				checkModal();
				window.setTimeout( checkModal, 200 );
				window.setTimeout( checkModal, 500 );
				window.setTimeout( checkModal, 1000 );

				bindSaveAndSubmitGuards( editor );
				scanForLockButtons( document.body );
			} );

			// Migliora il supporto ai link ancora e al dark mode dentro la finestra Anteprima di TinyMCE
			if ( editor.windowManager && typeof editor.windowManager.open === 'function' && ! editor.windowManager._mcePreviewPatched ) {
				var rawWindowOpen = editor.windowManager.open;
				editor.windowManager.open = function ( spec, params ) {
					if ( spec && spec.initialData && typeof spec.initialData.preview === 'string' && spec.title === 'Preview' ) {
						var isDarkPreview = resolveTheme().skin === 'oxide-dark';
						var previewDarkStyle = isDarkPreview
							? '<style id="mce-preview-dark-style">html,body{background-color:#222f3e !important;color:#f8fafc;}</style>'
							: '';
						var previewDarkContrastScript = isDarkPreview
							? '<script>(function(){try{function p(s){var m=(s||"").trim().toLowerCase().match(/^rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:[,\\/\\s]+([\\d.]+))?\\s*\\)$/);if(!m)return null;return{r:+m[1],g:+m[2],b:+m[3],a:m[4]!==undefined?+m[4]:1};}function bl(f,b){return f.a>=0.99?f:{r:Math.round(f.r*f.a+b.r*(1-f.a)),g:Math.round(f.g*f.a+b.g*(1-f.a)),b:Math.round(f.b*f.a+b.b*(1-f.a)),a:1};}function lum(c){return [c.r,c.g,c.b].reduce(function(acc,v,i){v/=255;v=v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);return acc+v*[0.2126,0.7152,0.0722][i];},0);}function cr(a,b){var x=lum(a),y=lum(b);return(Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);}function r2h(r,g,b){r/=255;g/=255;b/=255;var mx=Math.max(r,g,b),mn=Math.min(r,g,b),h=0,s=0,l=(mx+mn)/2;if(mx!==mn){var d=mx-mn;s=l>0.5?d/(2-mx-mn):d/(mx+mn);h=(mx===r?(g-b)/d+(g<b?6:0):mx===g?(b-r)/d+2:(r-g)/d+4)/6;}return{h:h,s:s,l:l};}function h2r(h,s,l){function f(p,q,t){if(t<0)t+=1;if(t>1)t-=1;if(t<1/6)return p+(q-p)*6*t;if(t<1/2)return q;if(t<2/3)return p+(q-p)*(2/3-t)*6;return p;}if(s===0)return{r:Math.round(l*255),g:Math.round(l*255),b:Math.round(l*255),a:1};var q=l<0.5?l*(1+s):l+s-l*s,p=2*l-q;return{r:Math.round(f(p,q,h+1/3)*255),g:Math.round(f(p,q,h)*255),b:Math.round(f(p,q,h-1/3)*255),a:1};}function adj(f,b){var hsl=r2h(f.r,f.g,f.b),dark=lum(b)<0.25,lo=dark?Math.max(hsl.l,0.25):0.04,hi=dark?0.96:Math.min(hsl.l,0.65),best=null;for(var i=0;i<12;i++){var md=(lo+hi)/2,c=h2r(hsl.h,hsl.s,md);if(cr(c,b)>=4.8){best=c;if(dark)hi=md;else lo=md;}else{if(dark)lo=md;else hi=md;}}return best||(dark?{r:226,g:232,b:240}:{r:17,g:24,b:39});}var defBg={r:34,g:47,b:62,a:1};var els=document.body?document.body.querySelectorAll("*"):[];for(var k=0;k<els.length;k++){var el=els[k],tg=el.tagName;if(tg==="SCRIPT"||tg==="STYLE"||tg==="IFRAME"||tg==="SVG"||tg==="IMG")continue;var txt=false;for(var n=el.firstChild;n;n=n.nextSibling){if(n.nodeType===3&&n.nodeValue.trim()){txt=true;break;}}if(!txt)continue;var bg=defBg,st=[],cur=el;while(cur&&cur.nodeType===1){st.push(cur);if(cur===document.body)break;cur=cur.parentElement;}for(var j=st.length-1;j>=0;j--){var pb=p(getComputedStyle(st[j]).backgroundColor);if(pb&&pb.a>0.01)bg=bl(pb,bg);}var fg=p(getComputedStyle(el).color);if(!fg||fg.a<0.05)continue;var ef=fg.a<0.99?bl(fg,bg):fg;if(cr(ef,bg)<4.5){var nc=adj(ef,bg);el.style.setProperty("color","rgb("+nc.r+","+nc.g+","+nc.b+")","important");}}}catch(e){}})();</' + 'script>'
							: '';
						var previewAnchorScript = '<script>(function(){document.addEventListener("click",function(ev){var a=ev.target&&ev.target.closest?ev.target.closest("a[href]"):null;if(!a)return;var href=(a.getAttribute("href")||"").trim();var hashIdx=href.indexOf("#");if(hashIdx===-1)return;var hash=href.slice(hashIdx+1);if(!hash)return;if(hashIdx>0){try{var baseEl=document.querySelector("base[href]");var resolved=new URL(href,baseEl?baseEl.href:location.href);var cur=new URL(baseEl?baseEl.href:location.href);if(resolved.origin!==cur.origin||resolved.pathname.replace(/\\/+$/,"")!==cur.pathname.replace(/\\/+$/,""))return;}catch(e){return;}}ev.preventDefault();if(ev.stopImmediatePropagation)ev.stopImmediatePropagation();var decoded=hash;try{decoded=decodeURIComponent(hash);}catch(e){}var candidates=[];document.querySelectorAll("[id]").forEach(function(el){var eid=el.getAttribute("id");if(eid===hash||eid===decoded)candidates.push(el);});var target=null;for(var i=0;i<candidates.length;i++){var c=candidates[i];var ch=(c.getAttribute("href")||"").trim();if(!(c.tagName==="A"&&(ch==="#"+hash||ch==="#"+decoded))){target=c;break;}}if(!target){var named=document.querySelectorAll("[name]");for(var j=0;j<named.length;j++){var nm=named[j].getAttribute("name");if(nm===hash||nm===decoded){target=named[j];break;}}}if(!target&&candidates.length)target=candidates[0];if(target&&target.scrollIntoView)target.scrollIntoView({behavior:"smooth",block:"start"});},true);})();</' + 'script>';
						var patchedHtml = spec.initialData.preview.replace( /<body([^>]*)>/i, function ( m, attrs ) {
							if ( /\bclass\s*=\s*["'][^"']*["']/i.test( attrs ) ) {
								attrs = attrs.replace( /\bclass\s*=\s*(["'])([^"']*)\1/i, 'class=$1$2 mce-hide-anchor-badges$1' );
							} else {
								attrs += ' class="mce-hide-anchor-badges"';
							}
							return '<body' + attrs + ' data-mce-preview="1">';
						} );
						if ( previewDarkStyle ) {
							if ( /<\/head>/i.test( patchedHtml ) ) {
								patchedHtml = patchedHtml.replace( /<\/head>/i, previewDarkStyle + '</head>' );
							} else {
								patchedHtml = previewDarkStyle + patchedHtml;
							}
						}
						if ( /<\/body>/i.test( patchedHtml ) ) {
							patchedHtml = patchedHtml.replace( /<\/body>/i, previewAnchorScript + previewDarkContrastScript + '</body>' );
						} else {
							patchedHtml += previewAnchorScript + previewDarkContrastScript;
						}
						spec = Object.assign( {}, spec, {
							initialData: Object.assign( {}, spec.initialData, { preview: patchedHtml } )
						} );
					}
					return rawWindowOpen.call( this, spec, params );
				};
				editor.windowManager._mcePreviewPatched = true;
			}

			editor.on( 'OpenWindow', function () {
				window.setTimeout( function () {
					scanForLockButtons( document.body );
				}, 50 );
				window.setTimeout( function () {
					scanForLockButtons( document.body );
				}, 200 );
			} );

			// Allinea stile inline e classe di allineamento: evita casi come class="alignleft" + style="float: none"
			// (visibili correttamente solo nell'editor, dove il CSS usa !important, ma non sul sito pubblicato).
			function mceNormalizeImageAlignment( root ) {
				if ( ! root || ! root.querySelectorAll ) return;
				var nodes = root.querySelectorAll( 'img, figure' );
				Array.prototype.forEach.call( nodes, function ( el ) {
					var cls = el.classList;
					if ( ! cls ) return;
					var st = el.style;
					if ( cls.contains( 'alignleft' ) ) {
						st.setProperty( 'float', 'left' );
						st.setProperty( 'margin', '0.5em 1.5em 0.5em 0' );
						if ( st.display === 'block' ) st.removeProperty( 'display' );
						st.removeProperty( 'clear' );
					} else if ( cls.contains( 'alignright' ) ) {
						st.setProperty( 'float', 'right' );
						st.setProperty( 'margin', '0.5em 0 0.5em 1.5em' );
						if ( st.display === 'block' ) st.removeProperty( 'display' );
						st.removeProperty( 'clear' );
					} else if ( cls.contains( 'aligncenter' ) ) {
						st.setProperty( 'float', 'none' );
						st.setProperty( 'display', 'block' );
						st.setProperty( 'margin-left', 'auto' );
						st.setProperty( 'margin-right', 'auto' );
					} else if ( cls.contains( 'alignnone' ) ) {
						st.setProperty( 'float', 'none' );
					}
					if ( ! el.getAttribute( 'style' ) ) el.removeAttribute( 'style' );
				} );
			}

			// Serializzazione (salvataggio / tab Testo): corregge il DOM clonato prima dell'output.
			editor.on( 'PreProcess', function ( e ) {
				mceNormalizeImageAlignment( e.node );
				mceCleanTransientAnchorClasses( e.node );
			} );

			// Caricamento di contenuti esistenti e modifiche dal dialogo immagine (classe scelta dall'elenco).
			editor.on( 'SetContent', function () {
				mceNormalizeImageAlignment( editor.getBody() );
				ensureInlineAnchorStyles( editor );
				applyAnchorBadgesVisibility( editor );
				tagPlaylistEmbedsInEditor( editor );
				applyDarkContrastAdjustments( editor );
			} );
			editor.on( 'ExecCommand', function ( e ) {
				var c = ( e.command || '' ).toLowerCase();
				if ( c === 'mceupdateimage' || c === 'mceimage' || c === 'mceinsertcontent' ) {
					mceNormalizeImageAlignment( editor.getBody() );
					syncTargetElement( editor );
				}
				tagPlaylistEmbedsInEditor( editor );
				applyDarkContrastAdjustments( editor );
			} );

			editor.on( 'BeforeSetContent', function ( e ) {
				if ( e.content && typeof e.content === 'string' ) {
					// Se il contenuto è stato escapato in entità HTML (es. inizia con &lt;p o &lt;iframe o &lt;div)
					if ( /^\s*&lt;(?:p|div|table|ul|ol|h[1-6]|blockquote|iframe|section|article|a|em|strong|img)/i.test( e.content ) ) {
						e.content = decodeEscapedHtml( e.content );
					}

					// Se il contenuto contiene nuove righe (\n) ma non è strutturato in tag a blocchi (<p>),
					// applichiamo wpautop per preservare paragrafi, spazi e a capo (solo se non contiene già tag di blocco)
					if ( e.content.indexOf( '\n' ) !== -1 ) {
						var hasBlock = /<\/?(?:p|div|table|ul|ol|h[1-6]|blockquote|iframe|section|article)/i.test( e.content );
						if ( ! hasBlock ) {
							e.content = wpautop( e.content );
						}
					}

					// Normalizza timestamp per iframe di YouTube (converte t= o start= in secondi)
					if ( e.content.indexOf( 'youtube' ) !== -1 || e.content.indexOf( 'youtu.be' ) !== -1 ) {
						e.content = normalizeYoutubeIframeHtml( e.content );
					}

					// Se il contenuto contiene più di un iframe o video dentro lo stesso paragrafo, separali preservando l'allineamento
					if ( e.content.indexOf( '<iframe' ) !== -1 || e.content.indexOf( '<video' ) !== -1 ) {
						e.content = separateMultipleIframesInHtml( e.content );
					}

					// Corregge link senza schema
					if ( e.content.indexOf( '<a ' ) !== -1 || e.content.indexOf( '<a\t' ) !== -1 ) {
						e.content = e.content.replace( /(<a\s+[^>]*?href\s*=\s*["'])([^"']+)(["'][^>]*?>)/gi, function ( match, prefix, href, suffix ) {
							var trimmed = ( href || '' ).trim();
							if ( ! trimmed || /^[a-z][a-z0-9+.-]*:/i.test( trimmed ) || /^[\/#!.?]/i.test( trimmed ) ) {
								return match;
							}
							return prefix + 'https://' + trimmed + suffix;
						} );
					}
				}
			} );

			editor.on( 'SaveContent', function ( e ) {
				if ( ! e.content ) {
					return;
				}
				if ( e.content.indexOf( 'mce-yt-editor-playlist-badge' ) !== -1 ) {
					e.content = e.content.replace( /<(?:span|div)\b[^>]*class=["'][^"']*\bmce-yt-editor-playlist-badge\b[^"']*["'][^>]*>[\s\S]*?<\/(?:span|div)>/gi, '' );
				}
				if ( e.content.indexOf( 'data-mce-dc' ) !== -1 || e.content.indexOf( 'data-mce-yt-playlist' ) !== -1 ) {
					e.content = e.content
						.replace( /\s+data-mce-dc=["'][^"']*["']/gi, '' )
						.replace( /\s+data-mce-yt-playlist=["'][^"']*["']/gi, '' );
				}
				if ( e.content.indexOf( 'mce-anchor-flash' ) !== -1 || e.content.indexOf( 'mce-hide-anchor-badges' ) !== -1 ) {
					e.content = e.content
						.replace( /\b(?:mce-anchor-flash|mce-hide-anchor-badges)\b/g, '' )
						.replace( /\sclass=["']\s*["']/gi, '' );
				}
				if ( e.content.indexOf( 'youtube' ) !== -1 || e.content.indexOf( 'youtu.be' ) !== -1 ) {
					e.content = normalizeYoutubeIframeHtml( e.content );
				}
				if ( e.content.indexOf( '<iframe' ) !== -1 || e.content.indexOf( '<video' ) !== -1 ) {
					e.content = separateMultipleIframesInHtml( e.content );
				}
				if ( e.content.indexOf( '<a ' ) !== -1 || e.content.indexOf( '<a\t' ) !== -1 ) {
					e.content = e.content.replace( /(<a\s+[^>]*?href\s*=\s*["'])([^"']+)(["'][^>]*?>)/gi, function ( match, prefix, href, suffix ) {
						var trimmed = ( href || '' ).trim();
						if ( ! trimmed || /^[a-z][a-z0-9+.-]*:/i.test( trimmed ) || /^[\/#!.?]/i.test( trimmed ) ) {
							return match;
						}
						return prefix + 'https://' + trimmed + suffix;
					} );
				}
			} );

			editor.on( 'focus', function () {
				window.wpActiveEditor = editor.id;
			} );

			// Shim di compatibilità per API TinyMCE 4 (addButton / addMenuItem) usate da alcuni plugin/blocchi legacy
			if ( typeof editor.addButton !== 'function' && editor.ui && editor.ui.registry ) {
				editor.addButton = function ( name, spec ) {
					try {
						if ( ! name || ! spec ) return;
						var mapped = {
							text: spec.text || '',
							tooltip: spec.tooltip || spec.title || '',
							icon: spec.icon || undefined,
							onAction: function () {
								if ( typeof spec.onclick === 'function' ) {
									spec.onclick.call( this );
								} else if ( typeof spec.onAction === 'function' ) {
									spec.onAction.call( this );
								} else if ( spec.cmd ) {
									editor.execCommand( spec.cmd );
								}
							}
						};
						editor.ui.registry.addButton( name, mapped );
					} catch ( errBtn ) {}
				};
			}

			if ( typeof editor.addMenuItem !== 'function' && editor.ui && editor.ui.registry ) {
				editor.addMenuItem = function ( name, spec ) {
					try {
						if ( ! name || ! spec ) return;
						var mapped = {
							text: spec.text || spec.title || name,
							icon: spec.icon || undefined,
							onAction: function () {
								if ( typeof spec.onclick === 'function' ) {
									spec.onclick.call( this );
								} else if ( typeof spec.onAction === 'function' ) {
									spec.onAction.call( this );
								} else if ( spec.cmd ) {
									editor.execCommand( spec.cmd );
								}
							}
						};
						editor.ui.registry.addMenuItem( name, mapped );
					} catch ( errMenu ) {}
				};
			}

			if ( typeof originalSetup === 'function' ) {
				try {
					originalSetup( editor );
				} catch ( errSetup ) {
					if ( window.console && typeof window.console.warn === 'function' ) {
						window.console.warn( 'MCE setup callback error:', errSetup );
					}
				}
			}
		};

		return config;
	}

	function syncWpEditorL10n() {
		if ( typeof window.wpEditorL10n !== 'object' || ! window.wpEditorL10n ) {
			window.wpEditorL10n = {};
		}
		if ( typeof window.wpEditorL10n.tinymce !== 'object' || ! window.wpEditorL10n.tinymce ) {
			window.wpEditorL10n.tinymce = {};
		}
		if ( settings.editorBaseUrl ) {
			window.wpEditorL10n.tinymce.baseURL = settings.editorBaseUrl;
			window.wpEditorL10n.tinymce.suffix = '.min';
		} else if ( ! window.wpEditorL10n.tinymce.suffix ) {
			window.wpEditorL10n.tinymce.suffix = '.min';
		}
		if ( ! window.wpEditorL10n.tinymce.settings ) {
			window.wpEditorL10n.tinymce.settings = {};
		}
	}

	syncWpEditorL10n();

	// Protegge overrideDefaults affinché Gutenberg (core/freeform) non reimposti base_url su /wp-includes/js/tinymce
	if ( tinymce.EditorManager && typeof tinymce.EditorManager.overrideDefaults === 'function' && ! tinymce.EditorManager._mceOverrideWrapped ) {
		var origOverrideDefaults = tinymce.EditorManager.overrideDefaults;
		tinymce.EditorManager.overrideDefaults = function ( defaults ) {
			var patched = Object.assign( {}, defaults || {} );
			if ( settings.editorBaseUrl ) {
				patched.base_url = settings.editorBaseUrl;
				patched.suffix = '.min';
			}
			return origOverrideDefaults.call( this, patched );
		};
		tinymce.EditorManager._mceOverrideWrapped = true;
	}

	function wrapWpEditor( editorObj ) {
		if ( ! editorObj || editorObj._modernMceWrapped ) {
			return;
		}
		var originalInit = editorObj.initialize;
		if ( typeof originalInit === 'function' ) {
			editorObj.initialize = function ( id, userSettings ) {
				userSettings = userSettings || {};
				if ( userSettings.tinymce && typeof userSettings.tinymce === 'object' ) {
					delete userSettings.tinymce.toolbar1;
					delete userSettings.tinymce.toolbar2;
					delete userSettings.tinymce.toolbar3;
					delete userSettings.tinymce.toolbar4;
					userSettings.tinymce.toolbar = toolbar;
				}
				return originalInit.call( this, id, userSettings );
			};
		}
		editorObj._modernMceWrapped = true;
	}

	var legacyEditorApi = {
		initialize: function ( id, userSettings ) {
			userSettings = userSettings || {};
			if ( userSettings.tinymce === false ) {
				return;
			}
			var rawTinymce = ( userSettings.tinymce && typeof userSettings.tinymce === 'object' )
				? userSettings.tinymce
				: ( ( typeof userSettings === 'object' && ! userSettings.tinymce ) ? userSettings : {} );
			var config = Object.assign( {}, rawTinymce );
			config.id = id;
			if ( window.tinymce && id ) {
				var existing = window.tinymce.get( id );
				if ( existing ) {
					try {
						existing.remove();
					} catch ( errRem ) {}
				}
			}
			if ( ! config.target && ! config.selector && id ) {
				var el = document.getElementById( id );
				if ( el ) {
					if ( el.value && typeof el.value === 'string' ) {
						if ( /^\s*&lt;(?:p|div|table|ul|ol|h[1-6]|blockquote|iframe|section|article|a|em|strong|img)/i.test( el.value ) ) {
							el.value = decodeEscapedHtml( el.value );
						}
					}
					config.target = el;
				} else {
					config.selector = '#' + id;
				}
			}
			return tinymce.init( config );
		},
		remove: function ( id ) {
			if ( window.tinymce ) {
				var ed = window.tinymce.get( id );
				if ( ed ) {
					ed.remove();
				}
			}
		},
		get: function ( id ) {
			return window.tinymce ? window.tinymce.get( id ) : null;
		},
		getContent: function ( id ) {
			if ( window.tinymce ) {
				var ed = window.tinymce.get( id );
				if ( ed ) {
					return ed.getContent();
				}
			}
			var el = document.getElementById( id );
			return el ? el.value : '';
		},
		setContent: function ( id, content ) {
			if ( typeof content === 'string' ) {
				if ( /^\s*&lt;(?:p|div|table|ul|ol|h[1-6]|blockquote|iframe|section|article|a|em|strong|img)/i.test( content ) ) {
					content = decodeEscapedHtml( content );
				}
			}
			if ( window.tinymce ) {
				var ed = window.tinymce.get( id );
				if ( ed ) {
					return ed.setContent( content );
				}
			}
			var el = document.getElementById( id );
			if ( el ) {
				el.value = content;
			}
		},
		getDefaultSettings: function () {
			var mceDefaults = ( window.wpEditorL10n && window.wpEditorL10n.tinymce && window.wpEditorL10n.tinymce.settings )
				? Object.assign( {}, window.wpEditorL10n.tinymce.settings )
				: {};
			return {
				tinymce: mceDefaults,
				quicktags: {
					buttons: 'strong,em,link,ul,ol,li,code'
				}
			};
		}
	};

	function installLegacyApiMethods( targetObj ) {
		if ( ! targetObj || typeof targetObj !== 'object' ) {
			return;
		}
		if ( typeof targetObj.initialize !== 'function' ) {
			targetObj.initialize = legacyEditorApi.initialize;
		}
		if ( typeof targetObj.remove !== 'function' ) {
			targetObj.remove = legacyEditorApi.remove;
		}
		if ( typeof targetObj.get !== 'function' ) {
			targetObj.get = legacyEditorApi.get;
		}
		if ( typeof targetObj.getContent !== 'function' ) {
			targetObj.getContent = legacyEditorApi.getContent;
		}
		if ( typeof targetObj.setContent !== 'function' ) {
			targetObj.setContent = legacyEditorApi.setContent;
		}
		if ( typeof targetObj.getDefaultSettings !== 'function' ) {
			targetObj.getDefaultSettings = legacyEditorApi.getDefaultSettings;
		}
		wrapWpEditor( targetObj );
	}

	// Shim e wrapper per window.wp.oldEditor e window.wp.editor usati da Gutenberg e dai blocchi "Editor classico".
	// Nota: in Gutenberg, l'inline script di WordPress su 'editor' esegue "window.wp.oldEditor = window.wp.editor;",
	// quindi window.wp.oldEditor potrebbe già essere un oggetto (@wordpress/editor) privo di .initialize().
	function ensureWpOldEditor() {
		if ( typeof window.wp === 'undefined' ) {
			window.wp = {};
		}
		if ( typeof window.wp.oldEditor !== 'object' || ! window.wp.oldEditor ) {
			window.wp.oldEditor = {};
		}
		installLegacyApiMethods( window.wp.oldEditor );

		if ( typeof window.wp.editor !== 'object' || ! window.wp.editor ) {
			window.wp.editor = {};
		}
		installLegacyApiMethods( window.wp.editor );
	}

	ensureWpOldEditor();

	// Intercetta tinymce.init per garantire che qualsiasi inizializzazione
	// (anche dai blocchi Gutenberg) sia sanificata per TinyMCE moderno
	var rawInit = tinymce.init;
	tinymce.init = function ( config ) {
		var sanitized = sanitizeConfig( config || {} );
		return rawInit.call( tinymce, sanitized );
	};

	/**
	 * Individua tutte le textarea che WordPress normalmente inizializzerebbe
	 * come editor TinyMCE. Sono identificate dalla classe "wp-editor-area"
	 * che WordPress applica sempre, indipendentemente dal contenuto/tema.
	 */
	function getEditorTargets() {
		var nodes = document.querySelectorAll( 'textarea.wp-editor-area' );
		return Array.prototype.slice.call( nodes );
	}

	/**
	 * Conserva la configurazione di inizializzazione di ciascun editor,
	 * per poterlo ricreare correttamente se il tema di sistema cambia
	 * (TinyMCE 6/7 non espone più editor.settings).
	 */
	var initialConfigs = {};

	function initEditor( textarea ) {
		if ( textarea && textarea.value && typeof textarea.value === 'string' ) {
			if ( /^\s*&lt;(?:p|div|table|ul|ol|h[1-6]|blockquote|iframe|section|article|a|em|strong|img)/i.test( textarea.value ) ) {
				textarea.value = decodeEscapedHtml( textarea.value );
			}
		}
		if ( textarea.id ) {
			initialConfigs[ textarea.id ] = { target: textarea };
		}
		tinymce.init( { target: textarea } );
	}

	function initAll() {
		getEditorTargets().forEach( function ( textarea ) {
			// Evita doppie inizializzazioni se lo script viene eseguito più volte.
			if ( textarea.dataset.mceModernInit === '1' ) {
				return;
			}
			textarea.dataset.mceModernInit = '1';
			initEditor( textarea );
		} );
	}

	function isDarkModeActiveNow() {
		return !! ( document.body && document.body.classList && document.body.classList.contains( 'mce-dark-mode-active' ) );
	}

	function applyInlineDarkPopoverTheme( pop ) {
		if ( ! pop ) {
			return;
		}
		var dark = isDarkModeActiveNow();
		var content = pop.querySelector( '.components-popover__content' ) || ( pop.classList.contains( 'components-popover__content' ) ? pop : null );
		if ( dark ) {
			pop.style.setProperty( '--wp-components-color-background', '#1e293b', 'important' );
			pop.style.setProperty( '--wp-components-color-foreground', '#f1f5f9', 'important' );
			if ( content ) {
				content.style.setProperty( '--wp-components-color-background', '#1e293b', 'important' );
				content.style.setProperty( '--wp-components-color-foreground', '#f1f5f9', 'important' );
				content.style.setProperty( 'background-color', '#1e293b', 'important' );
				content.style.setProperty( 'background-image', 'none', 'important' );
				content.style.setProperty( 'color', '#f1f5f9', 'important' );
				content.style.setProperty( 'border-color', '#334155', 'important' );
			}
		} else {
			pop.style.removeProperty( '--wp-components-color-background' );
			pop.style.removeProperty( '--wp-components-color-foreground' );
			if ( content ) {
				content.style.removeProperty( '--wp-components-color-background' );
				content.style.removeProperty( '--wp-components-color-foreground' );
				content.style.removeProperty( 'background-color' );
				content.style.removeProperty( 'background-image' );
				content.style.removeProperty( 'color' );
				content.style.removeProperty( 'border-color' );
			}
		}
	}

	function isPreviewPopoverElement( pop ) {
		if ( ! pop || ! pop.classList ) {
			return false;
		}
		var cls = ( typeof pop.className === 'string' ) ? pop.className : '';
		if ( /preview-dropdown|preview-popover|editor-post-preview/i.test( cls ) ) {
			return true;
		}
		if ( pop.querySelector && pop.querySelector( '.editor-preview-dropdown__popover-content, .editor-preview-dropdown__button-resize, .edit-post-header-preview-button__button-resize, [class*="preview-dropdown"], [class*="preview-button"], [class*="editor-preview"], a[target^="wp-preview"], a[href*="preview=true"], a[href*="preview_id="], .editor-post-preview' ) ) {
			return true;
		}
		if ( pop.querySelector && pop.querySelector( '[role="menuitemradio"], .components-menu-group' ) ) {
			var txt = ( pop.textContent || '' ).toLowerCase();
			if ( /\b(desktop|tablet|mobile|dispositivi mobili|anteprima|preview|viewport|stili responsive)\b/i.test( txt ) ) {
				return true;
			}
		}
		return false;
	}

	function tagWpPreviewPopovers() {
		if ( ! document.body || ! document.querySelectorAll ) {
			return;
		}
		syncBodyDarkModeClass();
		var popovers = document.querySelectorAll( '.components-popover, .components-dropdown__content' );
		Array.prototype.forEach.call( popovers, function ( pop ) {
			if ( pop.classList.contains( 'mce-wp-preview-popover' ) || isPreviewPopoverElement( pop ) ) {
				pop.classList.add( 'mce-wp-preview-popover' );
				applyInlineDarkPopoverTheme( pop );
			}
		} );
	}

	function tagGutenbergBlockPlaylistsInDoc( doc ) {
		if ( ! doc || ! doc.querySelectorAll ) {
			return;
		}
		var blocks = doc.querySelectorAll( '.wp-block-embed' );
		Array.prototype.forEach.call( blocks, function ( block ) {
			var isPl = false;
			var iframe = block.querySelector( 'iframe[src]' );
			if ( iframe && isYoutubePlaylistUrlStr( iframe.getAttribute( 'src' ) || '' ) ) {
				isPl = true;
			}
			if ( ! isPl ) {
				var input = block.querySelector( 'input.components-placeholder__input, input[type="url"]' );
				if ( input && isYoutubePlaylistUrlStr( input.value || '' ) ) {
					isPl = true;
				}
			}
			if ( isPl ) {
				block.classList.add( 'mce-wp-block-playlist' );
			} else {
				block.classList.remove( 'mce-wp-block-playlist' );
			}
		} );
	}

	function tagGutenbergBlockPlaylists() {
		tagGutenbergBlockPlaylistsInDoc( document );
		var canvasFrame = document.querySelector( 'iframe[name="editor-canvas"]' );
		if ( canvasFrame ) {
			try {
				if ( canvasFrame.contentDocument ) {
					tagGutenbergBlockPlaylistsInDoc( canvasFrame.contentDocument );
				}
			} catch ( e ) {}
			if ( canvasFrame.dataset.mcePlWatched !== '1' ) {
				canvasFrame.dataset.mcePlWatched = '1';
				canvasFrame.addEventListener( 'load', function () {
					try {
						if ( canvasFrame.contentDocument ) {
							tagGutenbergBlockPlaylistsInDoc( canvasFrame.contentDocument );
						}
					} catch ( errLoad ) {}
				} );
			}
		}
	}

	function onDomReady() {
		syncBodyDarkModeClass();
		syncWpEditorL10n();
		ensureWpOldEditor();
		initAll();
		tagWpPreviewPopovers();
		tagGutenbergBlockPlaylists();
		window.setTimeout( tagWpPreviewPopovers, 300 );
		window.setTimeout( tagGutenbergBlockPlaylists, 500 );
	}

	if ( document.readyState === 'loading' ) {
		document.addEventListener( 'DOMContentLoaded', onDomReady );
	} else {
		onDomReady();
	}

	document.addEventListener( 'click', function ( ev ) {
		var t = ev.target && ev.target.closest ? ev.target.closest( '.editor-preview-dropdown__toggle, .editor-post-preview, button[aria-label*="Anteprima" i], button[aria-label*="Preview" i], button[aria-label*="Visualizza" i]' ) : null;
		if ( t ) {
			window.setTimeout( tagWpPreviewPopovers, 0 );
			window.setTimeout( tagWpPreviewPopovers, 40 );
			window.setTimeout( tagWpPreviewPopovers, 150 );
		}
	}, true );

	/**
	 * Alcuni plugin (es. SiteOrigin Page Builder) creano le proprie
	 * textarea.wp-editor-area dinamicamente, quando l'utente apre un
	 * dialog di modifica widget — quindi dopo che la scansione iniziale
	 * è già passata. Un MutationObserver, con un piccolo debounce per
	 * evitare scansioni ripetute durante manipolazioni massive del DOM
	 * (es. drag&drop di righe/widget), copre anche questi casi.
	 */
	var rescanTimer = null;
	function scheduleRescan() {
		window.clearTimeout( rescanTimer );
		rescanTimer = window.setTimeout( initAll, 250 );
	}

	function startMutationObserver() {
		if ( ! ( 'MutationObserver' in window ) || ! document.body ) {
			return;
		}
		var observer = new MutationObserver( function ( mutations ) {
			var hasNewNodes = false;
			var hasPopoverAttr = false;
			for ( var i = 0; i < mutations.length; i++ ) {
				var m = mutations[ i ];
				if ( m.addedNodes && m.addedNodes.length > 0 ) {
					hasNewNodes = true;
				}
				if ( m.type === 'attributes' && m.target && m.target.classList && ( m.target.classList.contains( 'components-popover' ) || m.target.classList.contains( 'components-dropdown__content' ) ) ) {
					hasPopoverAttr = true;
				}
			}
			if ( hasNewNodes ) {
				scheduleRescan();
				scanForLockButtons( document.body );
				tagWpPreviewPopovers();
				tagGutenbergBlockPlaylists();
			} else if ( hasPopoverAttr ) {
				tagWpPreviewPopovers();
			}
		} );

		observer.observe( document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: [ 'class', 'style' ]
		} );
	}

	if ( document.body ) {
		startMutationObserver();
	} else {
		document.addEventListener( 'DOMContentLoaded', startMutationObserver );
	}

	// Aggiorna live il tema se l'utente cambia preferenza di sistema
	// e l'impostazione del plugin è "system".
	if ( settings.darkMode === 'system' && window.matchMedia ) {
		window.matchMedia( '(prefers-color-scheme: dark)' ).addEventListener( 'change', function () {
			syncBodyDarkModeClass();
			getEditorTargets().forEach( function ( textarea ) {
				var editor = tinymce.get( textarea.id );
				if ( ! editor || ! initialConfigs[ textarea.id ] ) {
					return;
				}
				var content = editor.getContent();
				var theme = resolveTheme();
				var config = Object.assign( {}, initialConfigs[ textarea.id ], {
					target: textarea,
					skin: theme.skin,
					content_css: theme.content_css,
				} );
				editor.remove();
				tinymce.init( config );
				textarea.value = content;
			} );
		} );
	}
} )();
