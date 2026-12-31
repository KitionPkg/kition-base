/** A request in the line. */
type Place = {
  readonly id: number
  readonly another: boolean
  readonly change: boolean
  /** It was answered, or refused. */
  readonly over: Promise<void>
  readonly end: () => void
}

/**
 * What waits for a part of the engine, and what was asked after it: each is answered, with the fonts and files
 * it waits for itself, before the next one begins, so nothing a person did is missing from what is saved, sent
 * to others or typed on, or stands in another place. An agent's or the host's work comes after the person's
 * before it, and never holds up the person's. What only reads comes after what was asked before it, and holds
 * up nobody.
 */
export class EngineLine {
  private places: Place[] = []

  /** Whether somebody stands in the line whom this request comes after. */
  isBefore(another: boolean): boolean {
    return this.ahead(another).length > 0
  }

  /** Whether a change of the document waits in it. */
  get changes(): boolean {
    return this.places.some((place) => place.change)
  }

  /**
   * Puts request `id` last in the line, where it `holds` up what comes after it until `over`. Answers when
   * everybody it comes after is through.
   */
  async join(id: number, { another, holds, change }: { another: boolean; holds: boolean; change: boolean }): Promise<void> {
    const ahead = this.ahead(another).map((place) => place.over)
    if (holds) {
      let end!: () => void
      const over = new Promise<void>((resolve) => (end = resolve))
      this.places.push({ id, another, change, over, end })
    }
    await Promise.all(ahead)
  }

  /** The request was answered: who comes after it goes on. */
  over(id: number) {
    const place = this.places.find((one) => one.id === id)
    if (!place) return
    this.places = this.places.filter((one) => one !== place)
    place.end()
  }

  /** Another document is opened: nobody waits any more. */
  clear() {
    const { places } = this
    this.places = []
    for (const place of places) place.end()
  }

  private ahead(another: boolean) {
    return this.places.filter((place) => another || !place.another)
  }
}
