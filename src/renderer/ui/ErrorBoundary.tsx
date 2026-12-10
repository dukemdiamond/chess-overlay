import { Component, type ReactNode } from 'react'

/**
 * Keeps one bad render from blanking a whole overlay window. Shows a short note
 * and tries again when `resetKey` changes (for example, the next move).
 */
export class ErrorBoundary extends Component<{ resetKey?: unknown; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error) {
    console.error('render failed', error)
  }

  componentDidUpdate(prev: { resetKey?: unknown }) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null })
  }

  render() {
    if (this.state.error) {
      return (
        <div className="render-error">
          Couldn't show this.{' '}
          <button className="link-btn" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
