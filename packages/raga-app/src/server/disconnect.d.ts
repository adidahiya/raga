declare module "disconnect" {
  export interface DiscogsClientOptions {
    consumerKey: string;
    consumerSecret: string;
  }

  export class Client {
    database(): Database;
    constructor(options: DiscogsClientOptions);
    constructor(userAgent: string, options: DiscogsClientOptions);
  }

  export interface Database {
    search(options: { artist: string; track: string; type: "release" }): Promise<SearchResults>;
  }

  export interface SearchResults {
    results: SearchResult[];
  }

  export interface SearchResult {
    genre?: string[];
  }
}
