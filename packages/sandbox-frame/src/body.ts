export interface Body {
  /**
   * must: at a given width the border box of the root element holds all that the markup lays out, from the top
   * of the document on, and is as tall whatever the height of the frame, which is made as tall as that box.
   */
  readonly html: string;
}
