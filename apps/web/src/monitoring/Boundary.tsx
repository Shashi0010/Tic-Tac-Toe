import { Component, type ReactNode } from 'react'
import { report } from './diagnostics'

export class Boundary extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    report({ kind: 'render_exception' })
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="game">
        <section className="panel" role="alert">
          <h1>We couldn’t display your game</h1>
          <p>Try reloading to recover your seat.</p>
          <button className="primary" onClick={() => location.reload()}>
            Try again
          </button>
          <a className="quiet" href="/">
            Back to lobby
          </a>
          <p>Reference E-1042</p>
        </section>
      </main>
    )
  }
}
