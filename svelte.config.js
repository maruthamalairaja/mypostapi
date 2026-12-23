import adapter from '@sveltejs/adapter-static';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		adapter: adapter({
			pages: 'build',
			assets: 'build',
			fallback: undefined,
			precompress: false,
			strict: true
		}),
		// Using a custom domain via static/CNAME, so the site is served from the
		// domain root. If you deploy to https://username.github.io/repo-name
		// instead (no custom domain), set this to '/repo-name'.
		csp: {
				// GitHub Pages cannot send headers, so SvelteKit emits this as a <meta> tag
				// (with hashes for its own inline scripts). connect-src stays open because this
				// is an API tester that must call arbitrary endpoints.
				mode: 'auto',
				directives: {
					'default-src': ['none'],
					'script-src': ['self', 'https://accounts.google.com'],
					'style-src': ['self', 'unsafe-inline', 'https://fonts.googleapis.com', 'https://accounts.google.com'],
					'font-src': ['self', 'https://fonts.gstatic.com'],
					'img-src': ['self', 'data:', 'blob:', 'https:'],
					'connect-src': ['self', 'https:', 'http:'],
					'frame-src': ['https://accounts.google.com'],
					'object-src': ['none'],
					'base-uri': ['self'],
					'form-action': ['self']
				}
			},
			paths: {
			base: ''
		}
	}
};

export default config;
