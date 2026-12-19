export interface Body {
  /**
   * must: at a given width the markup is laid out as tall as its content takes, and not as tall as the frame,
   * which is made as tall as the markup is laid out.
   */
  readonly html: string;
}
